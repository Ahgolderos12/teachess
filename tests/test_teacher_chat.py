"""The Teacher's chat, with a fake program in the place of Claude Code."""

import json
import os
import sys
import time
from collections.abc import Iterator
from dataclasses import replace
from pathlib import Path
from typing import Any

import chess
import pytest
from fastapi.testclient import TestClient

from teachess.api.app import ApiConfig
from teachess.coach.claude_code import (
    ClaudeCode,
    Conversation,
    TeacherError,
    _forget_old,
    _history,
    child_env,
)
from teachess.coach.prompts import teacher_chat_system_prompt
from teachess.coach.tools import line_facts, move_facts
from tests.test_api import config as api_config  # noqa: F401 - fixture
from tests.test_api import import_and_analyse, make_client, ok

FAKE = [sys.executable, str(Path(__file__).with_name("fake_claude.py"))]


@pytest.fixture
def client(api_config: ApiConfig, monkeypatch: pytest.MonkeyPatch) -> Iterator[TestClient]:  # noqa: F811
    monkeypatch.setenv("ANTHROPIC_API_KEY", "sk-never")
    yield from make_client(replace(api_config, teacher_command=FAKE))


def ask(client: TestClient, chat: str, text: str, **screen: Any) -> list[dict[str, Any]]:
    body = {"text": text, "screen": screen or None}
    response = client.post(f"/api/teacher/chats/{chat}/messages", json=body)
    assert response.status_code == 200, response.text
    return [json.loads(line[6:]) for line in response.text.splitlines() if line]


def calls(config: ApiConfig) -> list[dict[str, Any]]:
    lines = (config.db_path.parent / "calls.jsonl").read_text(encoding="utf-8").splitlines()
    return [json.loads(line) for line in lines]


def test_the_teacher_answers_about_the_move_on_screen(
    client: TestClient,
    api_config: ApiConfig,  # noqa: F811
) -> None:
    import_and_analyse(client)
    assert ok(client.get("/api/teacher")) == {"enabled": True, "available": True}
    chat = ok(client.post("/api/teacher/chats"), 201)["chat_id"]
    events = ask(client, chat, "¿Por qué?", game_id=1, ply=6)
    assert [e["type"] for e in events if e["type"] != "text"] == ["tool", "done"]
    assert "Qxf7# es mate." in "".join(e.get("text", "") for e in events)
    ask(client, chat, "¿Y entonces?", game_id=1, ply=6)
    ask(client, chat, "¿Y este?", game_id=1, ply=6, unsolved=True)

    first, second, third = calls(api_config)
    seen, question = first["message"].removeprefix("<en_pantalla>\n").split("\n</en_pantalla>\n\n")
    data = json.loads(seen)
    assert question == "¿Por qué?"
    assert data["game_id"] == 1 and data["jugada"]["move"] == "3...Nf6"
    assert data["jugada"]["played_by"] == "user" and "ejercicio_sin_resolver" not in data
    assert second["message"] == "¿Y entonces?"  # the same screen is not repeated
    assert '"ejercicio_sin_resolver": true' in third["message"]
    exercise = json.loads(third["message"].split("\n")[1])
    assert exercise["pistas"][-1] == "La pieza que se mueve: el peón de g7."
    # The Teacher cannot give away what it is not told.
    assert not {"jugada", "best_move", "engine_line", "explanation"} & set(exercise)
    # One conversation, continued; never with the API key.
    started = first["args"][first["args"].index("--session-id") + 1]
    assert second["args"][second["args"].index("--resume") + 1] == started
    assert not any(call["api_key"] for call in (first, second, third))


def test_a_position_comes_inside_the_conversation(client: TestClient) -> None:
    import_and_analyse(client)
    chat = ok(client.post("/api/teacher/chats"), 201)["chat_id"]
    events = ask(client, chat, "Empieza la clase.")
    board = next(e["board"] for e in events if e["type"] == "board")
    assert board["orientation"] == "black" and board["caption"] == "Contra Bob, jugada 3"


def test_problems_are_explained_and_the_conversation_can_go_on(
    client: TestClient,
    api_config: ApiConfig,  # noqa: F811
) -> None:
    chat = ok(client.post("/api/teacher/chats"), 201)["chat_id"]
    (limit,) = ask(client, chat, "límite")
    assert limit["type"] == "error" and "límite de uso de tu plan" in limit["message"]
    (dead,) = ask(client, chat, "muere")
    assert "sin responder" in dead["message"]
    assert ask(client, chat, "hola")[-1]["type"] == "done"
    ids = [c["args"][c["args"].index("--session-id") + 1] for c in calls(api_config)]
    assert len(set(ids)) == 3  # a failed start leaves its id half used
    assert client.post("/api/teacher/chats/zzz/messages", json={"text": "a"}).status_code == 404


def test_other_web_pages_cannot_spend_the_plan(client: TestClient) -> None:
    foreign = {"origin": "https://evil.example"}
    assert client.post("/api/teacher/chats", headers=foreign).status_code == 403
    own = {"origin": "http://testserver"}
    assert client.post("/api/teacher/chats", headers=own).status_code == 201


def test_without_claude_code_there_is_no_chat(
    api_config: ApiConfig,  # noqa: F811
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr("teachess.coach.claude_code.find_claude", lambda: None)
    for client in make_client(api_config):
        assert ok(client.get("/api/teacher")) == {"enabled": True, "available": False}
        assert client.post("/api/teacher/chats").status_code == 503


def test_claude_is_locked_down(tmp_path: Path) -> None:
    arguments = ClaudeCode(tmp_path / "db.sqlite", 18).arguments(tmp_path, Conversation())
    assert arguments[arguments.index("--tools") + 1] == ""  # no shell, no files
    assert arguments[arguments.index("--setting-sources") + 1] == ""
    assert arguments[arguments.index("--allowedTools") + 1] == "mcp__teachess"
    assert arguments[arguments.index("--permission-mode") + 1] == "dontAsk"
    assert "--strict-mcp-config" in arguments and "--no-chrome" in arguments
    env = {"ANTHROPIC_API_KEY": "sk", "CLAUDECODE": "1", "CLAUDE_CODE_SESSION_ID": "x", "PATH": "/"}
    assert child_env(env) == {"PATH": "/"}
    assert "<en_pantalla>" in teacher_chat_system_prompt()


def test_conversations_are_forgotten_when_teachess_closes(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("CLAUDE_CONFIG_DIR", str(tmp_path / "claude"))
    claude = ClaudeCode(tmp_path / "db.sqlite", 10, command=FAKE)
    folder = claude._workdir()
    history = _history(folder)
    history.mkdir(parents=True)
    other = history.with_name("another-project")
    other.mkdir()
    claude.close()
    assert not folder.exists() and not history.exists() and other.exists()


def test_leftover_conversations_are_deleted_a_day_later(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("CLAUDE_CONFIG_DIR", str(tmp_path / "claude"))
    old, recent = (_history(tmp_path / f"teachess-teacher-{name}") for name in ("old", "new"))
    other = old.with_name("another-project")
    for folder in (old, recent, other):
        folder.mkdir(parents=True)
    for folder in (old, other):
        os.utime(folder, (0, 0))
    _forget_old(tmp_path)
    assert not old.exists() and recent.exists() and other.exists()


def test_what_a_move_attacks_is_computed() -> None:
    # From a real game: the Teacher said that Qb4 attacked the queen on d3.
    board = chess.Board("r3k2r/pp1nnpp1/1q2p2p/2bpP2P/6P1/2NQ1N2/PPP2P2/R1B2RK1 w kq - 5 17")
    facts = line_facts(board, ("c3a4", "b6b4", "a4c5", "b4g4", "g1h1"))
    assert facts[1]["move"] == "17...Qb4"
    assert set(facts[1]["attacks"]) == {
        "el caballo de a4",
        "el peón de b2",
        "el peón de g4",
    }
    assert [fact["material"] for fact in facts][-2:] == ["blancas +2", "blancas +2"]


def test_what_a_move_changes_is_computed() -> None:
    # From real games: "opens the way to Qh5+", which was already possible.
    board = chess.Board("rnbqkbnr/pppp2pp/5p2/4P3/4P3/8/PPP2PPP/RNBQKBNR b KQkq - 0 3")
    facts = move_facts(board, board.parse_san("fxe5"))
    assert "Qh5" in facts["rival_checks_already_possible"] and facts["rival_checks_new"] == []
    # "Protects the knight before it can be attacked": it already was.
    board = chess.Board("r1bqkb1r/ppp2ppp/2n5/3np3/2B5/3P1N1P/PPP2PP1/RNBQ1RK1 b kq - 1 7")
    facts = move_facts(board, board.parse_san("Bd6"))
    before, after = (
        next(p for p in facts[key] if p["piece"] == "el caballo de d5")
        for key in ("own_attacked_before", "own_attacked_after")
    )
    assert before["attacked_by"] == after["attacked_by"] == ["el alfil de c4"]
    assert before["defended_by"] == ["la dama de d8"] and after["defended_by"] == []


def test_an_answer_that_never_comes_is_cut(tmp_path: Path) -> None:
    sleeper = [sys.executable, "-c", "import time; time.sleep(30)"]
    claude = ClaudeCode(tmp_path / "db.sqlite", 10, command=sleeper, timeout=0.3)
    start = time.monotonic()
    with pytest.raises(TeacherError, match="demasiado"):
        claude.ask(Conversation(), "hola", print, print, print)
    assert time.monotonic() - start < 10
    claude.close()
