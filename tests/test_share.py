"""Sharing from the owner's computer: the Tailscale link, both web servers and the backups."""

import os
import socket
import sqlite3
import threading
import time
from contextlib import closing
from datetime import date, timedelta
from pathlib import Path

import httpx
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from typer.testing import CliRunner

from teachess import cli
from teachess.accounts import tailscale
from teachess.accounts.backup import KEPT_DAYS, back_up
from teachess.accounts.store import AccountStore
from teachess.db import repository as repo
from tests.test_accounts import PASSWORD

NAME = "teachess.tail1234.ts.net"
URL = f"https://{NAME}"
FAKE_TAILSCALE = f"""#!/bin/sh
echo "$@" >> "$0.log"
case "$1" in
  status) echo '{{"BackendState": "'${{STATE:-Running}}'", "Self": {{"DNSName": "{NAME}."}}}}';;
  funnel) [ "$2" = reset ] || echo "To enable, visit: https://login.tailscale.com/f/funnel?node=x";;
esac
"""
TODAY = date(2026, 12, 30)


@pytest.fixture
def home(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    monkeypatch.chdir(tmp_path)
    monkeypatch.setenv("STOCKFISH_PATH", "")
    monkeypatch.setenv("TEACHESS_SHARE_URL", "")
    monkeypatch.setenv("CHESSCOM_USER", "alice")
    monkeypatch.setattr(cli, "_env_file", lambda: tmp_path / ".env")
    monkeypatch.setattr(tailscale.webbrowser, "open", lambda _: True)
    (tmp_path / ".env").write_text("CHESSCOM_USER=alice\n# mine\nTEACHESS_SYNC_HOURS=0\n")
    return tmp_path


@pytest.fixture
def fake_cli(home: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    if os.name != "posix":
        pytest.skip("the fake Tailscale is a shell script")
    program = home / "bin" / "tailscale"
    program.parent.mkdir()
    program.write_text(FAKE_TAILSCALE)
    program.chmod(0o755)
    monkeypatch.setenv("PATH", f"{program.parent}{os.pathsep}{os.environ['PATH']}")
    return program


def share(*args: str, answers: str = f"alfonso\n{PASSWORD}\n{PASSWORD}\n") -> tuple[int, str]:
    result = CliRunner().invoke(cli.app, ["share", *args], input=answers)
    return result.exit_code, result.output


def test_share_creates_the_owner_the_link_and_an_invitation(home: Path, fake_cli: Path) -> None:
    code, output = share()
    assert code == 0, output
    assert f"{URL}/invitation#" in output and "login.tailscale.com/f/funnel" in output
    calls = Path(f"{fake_cli}.log").read_text().splitlines()
    assert "set --hostname=teachess" in calls and "funnel --bg 8001" in calls
    env = (home / ".env").read_text()
    assert "CHESSCOM_USER=alice\n# mine\n" in env and URL in env
    owner = AccountStore(home / "data" / "accounts").find("alfonso")
    assert owner is not None and owner.owner and owner.chesscom == "alice"

    code, output = share(answers="")  # again: no questions, just another invitation
    assert code == 0 and "/invitation#" in output
    code, _ = share("--off")
    assert code == 0 and URL not in (home / ".env").read_text()
    assert Path(f"{fake_cli}.log").read_text().splitlines()[-1] == "funnel reset"


def test_share_explains_what_is_missing(
    home: Path, fake_cli: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("STATE", "NeedsLogin")
    code, output = share()
    assert code == 1 and "inicia sesión" in output
    fake_cli.unlink()
    monkeypatch.setattr(tailscale.shutil, "which", lambda _: None)
    code, output = share()
    assert code == 1 and "tailscale.com/download" in output
    assert URL not in (home / ".env").read_text()


def test_shared_and_local_use_the_same_games_but_only_one_asks_who_you_are(
    home: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    from teachess.ingest.pgn_file import load_pgn_text
    from tests.fakes import SCHOLAR_PGN

    AccountStore(home / "data" / "accounts").create("alfonso", PASSWORD, owner=True)
    with closing(repo.connect(home / "data" / "teachess.sqlite")) as conn:
        pgn = f'[White "Bob"]\n[Black "alice"]\n[Result "1-0"]\n\n{SCHOLAR_PGN}'
        repo.insert_game(conn, load_pgn_text(pgn, "alice", None).games[0])
    monkeypatch.setenv("TEACHESS_SHARE_URL", URL)
    served: list[FastAPI] = []
    monkeypatch.setattr(cli, "_run_web", lambda a, _, __, s: served.extend([a, s]))
    result = CliRunner().invoke(cli.app, ["serve", "--no-open-browser"])
    assert result.exit_code == 0 and URL in result.output
    local, shared = served
    with TestClient(local, base_url="http://127.0.0.1") as client:
        assert client.get("/api/status").json()["games"] == 1
        # The link never reaches this port, and it would refuse the link's name anyway.
        assert client.get("/api/status", headers={"host": URL[8:]}).status_code == 400
    with TestClient(shared, base_url=URL) as client:
        assert client.get("/api/status").status_code == 401
        assert client.get("/api/status", headers={"host": "127.0.0.1"}).status_code == 400
        login = {"username": "alfonso", "password": PASSWORD}
        assert client.post("/api/auth/login", json=login).status_code == 200
        assert client.get("/api/status").json()["games"] == 1


def test_both_servers_run_and_stop_together(monkeypatch: pytest.MonkeyPatch) -> None:
    import uvicorn

    with socket.socket() as probe:
        probe.bind(("127.0.0.1", 0))
        port = probe.getsockname()[1]
    answers: list[int] = []
    shared, local = FastAPI(), FastAPI()

    def run(app: FastAPI, **_: object) -> None:  # stands for the local server's lifetime
        assert app is local
        for _attempt in range(100):
            try:
                answers.append(httpx.get(f"http://127.0.0.1:{port + 1}/docs").status_code)
                return
            except httpx.ConnectError:
                time.sleep(0.05)

    monkeypatch.setattr(uvicorn, "run", run)
    cli._run_web(local, "127.0.0.1", port, shared)
    assert answers == [200]
    assert not any(t.name == "shared-web" for t in threading.enumerate())


def test_daily_backups_are_complete_and_limited(tmp_path: Path) -> None:
    source, folder = tmp_path / "games.sqlite", tmp_path / "backups"
    with closing(sqlite3.connect(source)) as conn, conn:
        conn.execute("CREATE TABLE t (n)")
        conn.execute("INSERT INTO t VALUES (7)")
    files = {"users/a/teachess.sqlite": source, "missing.sqlite": tmp_path / "nothing"}
    (folder / "my own folder").mkdir(parents=True)
    for day in range(KEPT_DAYS + 3):
        assert back_up(files, folder, TODAY + timedelta(days=day))
        assert not back_up(files, folder, TODAY + timedelta(days=day))  # once a day
    names = sorted(p.name for p in folder.iterdir())
    assert len(names) == KEPT_DAYS + 1 and names[0] == "2027-01-02" and names[-1] == "my own folder"
    with closing(sqlite3.connect(folder / names[0] / "users/a/teachess.sqlite")) as conn:
        assert conn.execute("SELECT n FROM t").fetchall() == [(7,)]


def test_a_deleted_account_disappears_from_the_backups_too(tmp_path: Path) -> None:
    local, folder = tmp_path / "local.sqlite", tmp_path / "backups"
    store = AccountStore(tmp_path / "accounts", owner_db=local, backups=folder)
    owner = store.create("alfonso", PASSWORD, owner=True)
    friend = store.create("friend", PASSWORD)
    for account in (owner, friend):
        repo.connect(store.db_path(account)).close()
    assert store.db_path(owner) == local
    back_up(store.databases(), folder, TODAY)
    copy = folder / TODAY.isoformat()
    assert (copy / "local.sqlite").is_file() and (copy / "accounts.sqlite").is_file()
    assert (copy / "users" / friend.id / "teachess.sqlite").is_file()
    store.delete(friend.id)
    store.purge_data()
    assert not (copy / "users" / friend.id).exists()
    assert local.is_file() and (copy / "local.sqlite").is_file()
