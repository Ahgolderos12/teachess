"""Accounts of a published Teachess: nobody gets in uninvited or sees somebody else's data."""

import sqlite3
from collections.abc import Iterator
from contextlib import closing
from dataclasses import replace
from pathlib import Path
from typing import Any

import httpx
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from starlette.websockets import WebSocketDisconnect
from typer.testing import CliRunner

from teachess import cli
from teachess.accounts.store import (
    INVITATION_SECONDS,
    SESSION_SECONDS,
    AccountError,
    AccountStore,
)
from teachess.api.app import ApiConfig
from teachess.api.hosted import MAX_FAILURES, create_hosted_app, public_origin
from teachess.api.jobs import JobManager
from teachess.db import repository as repo
from tests.test_api import InlineExecutor, config, ok  # noqa: F401 - `config` is a fixture

URL = "https://chess.example"
PASSWORD = "correct horse"


class Clock:
    now = 1_000_000.0

    def __call__(self) -> float:
        return self.now


@pytest.fixture
def clock() -> Clock:
    return Clock()


@pytest.fixture
def store(tmp_path: Path, clock: Clock) -> AccountStore:
    return AccountStore(tmp_path / "accounts", clock)


@pytest.fixture
def app(store: AccountStore, config: ApiConfig) -> FastAPI:  # noqa: F811
    store.create("alfonso", PASSWORD, owner=True, lichess="alice")
    return create_hosted_app(
        store,
        replace(config, job_manager=None),
        URL,
        lambda: JobManager(InlineExecutor()),  # type: ignore[arg-type]
    )


@pytest.fixture
def owner(app: FastAPI) -> Iterator[TestClient]:
    with TestClient(app, base_url=URL) as client:
        sign_in(client, "alfonso")
        yield client


def visitor(app: FastAPI) -> TestClient:
    """Another browser on the same running server."""
    return TestClient(app, base_url=URL)


def sign_in(client: TestClient, username: str, password: str = PASSWORD) -> httpx.Response:
    return client.post("/api/auth/login", json={"username": username, "password": password})


def join(app: FastAPI, owner: TestClient, username: str = "friend") -> TestClient:
    url = ok(owner.post("/api/auth/invitations"), 201)["url"]
    assert url.startswith(f"{URL}/invitation#")
    client = visitor(app)
    body = {"invitation": url.split("#")[1], "username": username, "password": PASSWORD}
    ok(client.post("/api/auth/signup", json=body), 201)
    return client


def test_without_a_session_only_the_web_and_the_sign_in_answer(
    app: FastAPI, owner: TestClient
) -> None:
    client = visitor(app)
    assert ok(client.get("/api/auth/me")) == {"accounts": True, "user": None}
    assert "teachess" in client.get("/games").text
    for method, path in (
        ("GET", "/api/status"),
        ("GET", "/api/games"),
        ("GET", "/api/games/1"),
        ("POST", "/api/imports"),
        ("POST", "/api/sync"),
        ("POST", "/api/engine/evaluate"),
        ("GET", "/api/unknown"),
        ("GET", "/api/auth/accounts"),
        ("POST", "/api/auth/invitations"),
        ("PUT", "/api/auth/players"),
        ("DELETE", "/api/auth/accounts/alfonso"),
    ):
        response = client.request(method, path, json={} if method != "GET" else None)
        assert response.status_code == 401, (method, path, response.text)
    client.cookies.set("teachess_session", "made-up")
    assert client.get("/api/games").status_code == 401
    assert "openapi" not in client.get("/openapi.json").text


def test_everybody_has_their_own_games(app: FastAPI, owner: TestClient) -> None:
    ok(owner.post("/api/sync"), 202)
    assert ok(owner.get("/api/status"))["games"] == 1
    friend = join(app, owner)
    assert ok(friend.get("/api/status"))["games"] == 0
    assert friend.get("/api/games/1").status_code == 404
    assert friend.get("/api/users/alice/today").status_code == 404
    assert friend.get("/api/sync").json()["users"] == {}

    # Once they say who they are, their own games come in; the owner's stay as they were.
    ok(friend.put("/api/auth/players", json={"lichess": "Bob"}))
    ok(friend.post("/api/sync"), 202)
    assert ok(friend.get("/api/status"))["users"] == ["Bob"]
    assert ok(owner.get("/api/status"))["users"] == ["alice"]


def test_the_owners_claude_and_api_key_are_out_of_reach(owner: TestClient) -> None:
    status = ok(owner.get("/api/status"))
    assert status["published"] is True and status["coach"]["web_enabled"] is False
    assert owner.get("/api/teacher").status_code == 404
    with (
        pytest.raises(WebSocketDisconnect),
        owner.websocket_connect("/api/teacher/terminal", headers={"origin": URL}),
    ):
        pass


def test_only_the_owner_manages_people(app: FastAPI, owner: TestClient) -> None:
    friend = join(app, owner)
    assert friend.post("/api/auth/invitations").status_code == 403
    assert friend.get("/api/auth/accounts").status_code == 403
    assert friend.delete("/api/auth/accounts/alfonso").status_code == 403
    people = ok(owner.get("/api/auth/accounts"))["accounts"]
    assert [p["username"] for p in people] == ["alfonso", "friend"]


def test_deleting_an_account_signs_out_and_removes_the_data(
    app: FastAPI, owner: TestClient, store: AccountStore
) -> None:
    friend = join(app, owner)
    ok(friend.get("/api/status"))
    account = store.find("friend")
    assert account is not None and store.db_path(account.id).is_file()
    ok(owner.delete("/api/auth/accounts/friend"))
    assert friend.get("/api/status").status_code == 401
    assert not store.db_path(account.id).parent.exists()
    assert owner.delete("/api/auth/accounts/alfonso").status_code == 400  # not yourself
    assert ok(owner.get("/api/status"))["games"] == 0


def test_an_invitation_works_once_and_expires(
    app: FastAPI, owner: TestClient, store: AccountStore, clock: Clock
) -> None:
    token = store.invite()
    body: dict[str, Any] = {"invitation": token, "username": "alfonso", "password": PASSWORD}
    client = visitor(app)
    assert client.post("/api/auth/signup", json=body).status_code == 400  # name taken
    body["username"] = "friend"
    assert client.post("/api/auth/signup", json={**body, "password": "short"}).status_code == 400
    ok(client.post("/api/auth/signup", json=body), 201)
    assert client.post("/api/auth/signup", json={**body, "username": "two"}).status_code == 400
    expired = store.invite()
    clock.now += INVITATION_SECONDS
    late = {**body, "username": "late", "invitation": expired}
    assert client.post("/api/auth/signup", json=late).status_code == 400


def test_guessing_a_password_is_slowed_down(app: FastAPI, owner: TestClient) -> None:
    client = visitor(app)
    for _ in range(MAX_FAILURES):
        assert sign_in(client, "alfonso", "wrong password").status_code == 401
    assert sign_in(client, "alfonso").status_code == 429  # even with the right one
    assert sign_in(client, "nobody").status_code == 401


def test_sessions_end(app: FastAPI, owner: TestClient, clock: Clock) -> None:
    other = visitor(app)
    cookie = sign_in(other, "ALFONSO").headers["set-cookie"].lower()
    assert "httponly" in cookie and "secure" in cookie and "samesite=lax" in cookie
    change = {"current": PASSWORD, "new": "another password"}
    assert owner.post("/api/auth/password", json={**change, "current": "x"}).status_code == 400
    ok(owner.post("/api/auth/password", json=change))
    assert other.get("/api/status").status_code == 401  # signed out everywhere else
    ok(owner.get("/api/status"))

    token = owner.cookies["teachess_session"]
    ok(owner.post("/api/auth/logout"))
    owner.cookies.set("teachess_session", token)
    assert owner.get("/api/status").status_code == 401
    ok(sign_in(owner, "alfonso", "another password"))
    clock.now += SESSION_SECONDS
    assert owner.get("/api/status").status_code == 401


def test_other_sites_cannot_write_or_frame(owner: TestClient) -> None:
    refused = owner.post("/api/sync", headers={"origin": "https://evil.example"})
    assert refused.status_code == 403
    ok(owner.post("/api/sync", headers={"origin": URL}), 202)
    headers = owner.get("/api/status").headers
    assert headers["x-frame-options"] == "DENY" and headers["cache-control"] == "no-store"
    assert owner.get("/api/status", headers={"host": "evil.example"}).status_code == 400


def test_secrets_are_not_stored_in_the_clear(store: AccountStore, tmp_path: Path) -> None:
    account = store.create("alfonso", PASSWORD)
    secrets = (PASSWORD, store.open_session(account.id), store.invite())
    stored = (tmp_path / "accounts" / "accounts.sqlite").read_bytes()
    assert all(secret.encode() not in stored for secret in secrets)


@pytest.mark.parametrize("username", ["ab", "con espacio", "../fuera", "ñandú", "x" * 31])
def test_invalid_usernames(store: AccountStore, username: str) -> None:
    with pytest.raises(AccountError):
        store.create(username, PASSWORD)


@pytest.mark.parametrize(
    "url", ["http://chess.example", "chess.example", f"{URL}/path", "ftp://localhost"]
)
def test_the_public_address_must_be_secure(url: str) -> None:
    with pytest.raises(AccountError):
        public_origin(url)
    assert public_origin("https://Chess.Example/") == URL
    assert public_origin("http://127.0.0.1:8000") == "http://127.0.0.1:8000"


def test_cli_copies_existing_data_without_touching_it(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    config: ApiConfig,  # noqa: F811
) -> None:
    from tests.test_api import import_and_analyse, make_client

    for client in make_client(config):
        import_and_analyse(client)
    before = config.db_path.read_bytes()
    monkeypatch.chdir(tmp_path)
    monkeypatch.setenv("TEACHESS_ACCOUNTS_DIR", str(tmp_path / "accounts"))
    runner = CliRunner()
    args = ["accounts", "create", "alfonso", "--owner", "--password", PASSWORD, "--database"]

    not_a_database = runner.invoke(cli.app, [*args, str(tmp_path / "secret.txt")])
    assert not_a_database.exit_code == 1  # and the name stays free for the next try
    created = runner.invoke(cli.app, [*args, str(config.db_path)])
    assert created.exit_code == 0, created.output
    assert "Partidas copiadas: 1" in created.output
    assert config.db_path.read_bytes() == before

    store = AccountStore(tmp_path / "accounts")
    account = store.find("alfonso")
    assert account is not None and account.owner
    with (
        closing(sqlite3.connect(config.db_path)) as old,
        closing(repo.connect(store.db_path(account.id))) as new,
    ):
        for table in ("games", "move_analysis", "position_evals", "exercise_attempts"):
            query = f"SELECT * FROM {table} ORDER BY 1, 2"
            assert [tuple(r) for r in new.execute(query)] == old.execute(query).fetchall()

    invited = runner.invoke(cli.app, ["accounts", "invite", "--public-url", URL])
    assert invited.output.startswith(f"{URL}/invitation#")
    reset = runner.invoke(cli.app, ["accounts", "password", "alfonso", "--password", "new one 123"])
    assert reset.exit_code == 0 and store.check_password("alfonso", "new one 123")


def test_cli_serves_with_accounts(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.chdir(tmp_path)
    monkeypatch.setenv("TEACHESS_ACCOUNTS_DIR", str(tmp_path / "accounts"))
    served: list[FastAPI] = []
    monkeypatch.setattr(cli, "_run_web", lambda app, host, port: served.append(app))
    runner = CliRunner()
    assert runner.invoke(cli.app, ["serve", "--public-url", "http://x.example"]).exit_code == 1
    assert runner.invoke(cli.app, ["serve", "--public-url", URL]).exit_code == 0
    with TestClient(served[0], base_url=URL) as client:
        assert client.get("/api/status").status_code == 401
