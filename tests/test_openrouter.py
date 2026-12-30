"""The Teacher with free models: a fake OpenRouter, never the real one."""

import base64
import hashlib
import json
from collections.abc import Iterator
from dataclasses import replace
from typing import Any
from urllib.parse import parse_qs, urlsplit

import httpx
import pytest
from fastapi.testclient import TestClient

from teachess.api.app import ApiConfig
from teachess.coach.openrouter import MODELS
from tests.test_api import config as api_config  # noqa: F401 - fixture
from tests.test_api import import_and_analyse, make_client, ok
from tests.test_teacher_chat import FAKE, ask

FEN = "r1bqkbnr/pppp1ppp/2n5/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR b KQkq - 3 3"


def stream(*deltas: dict[str, Any]) -> httpx.Response:
    chunks = [json.dumps({"choices": [{"delta": delta}]}) for delta in deltas]
    lines = [": OPENROUTER PROCESSING", *(f"data: {c}" for c in chunks), "data: [DONE]"]
    return httpx.Response(200, text="\n\n".join(lines) + "\n\n")


def use(tool: str, arguments: str) -> dict[str, Any]:
    function = {"name": tool, "arguments": arguments}
    return {"tool_calls": [{"index": 0, "id": "call", "function": function}]}


class FakeOpenRouter:
    def __init__(self) -> None:
        self.answers: list[httpx.Response] = []
        self.requests: list[dict[str, Any]] = []
        self.keys: list[str] = []

    def __call__(self, request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content)
        if request.url.path.endswith("/auth/keys"):
            self.requests.append(body)
            good = body["code"] == "good"
            return httpx.Response(200, json={"key": "sk-or-1"}) if good else httpx.Response(403)
        self.requests.append(body)
        self.keys.append(request.headers["authorization"])
        return self.answers.pop(0)


@pytest.fixture
def router() -> FakeOpenRouter:
    return FakeOpenRouter()


@pytest.fixture
def client(api_config: ApiConfig, router: FakeOpenRouter) -> Iterator[TestClient]:  # noqa: F811
    download = api_config.http_client

    def clients() -> httpx.Client:
        lichess = download()

        def route(request: httpx.Request) -> httpx.Response:
            if request.url.host == "openrouter.ai":
                return router(request)
            return lichess.send(request)

        return httpx.Client(transport=httpx.MockTransport(route))

    yield from make_client(replace(api_config, teacher_ais=("openrouter",), http_client=clients))


def connect(client: TestClient, code: str = "good") -> httpx.Response:
    url = ok(client.post("/api/teacher/connection"))["url"]
    assert url.startswith("https://openrouter.ai/auth?")
    back = "/api/teacher/connection/callback"
    return client.get(back, params={"code": code}, follow_redirects=False)


def test_the_player_connects_an_account_of_their_own(
    client: TestClient,
    router: FakeOpenRouter,
    api_config: ApiConfig,  # noqa: F811
) -> None:
    assert ok(client.get("/api/teacher"))["available"] is False
    assert client.post("/api/teacher/chats").status_code == 503
    # A code nobody asked for from here is not even sent.
    stray = client.get("/api/teacher/connection/callback?code=good", follow_redirects=False)
    assert stray.headers["location"].endswith("ia=error") and router.requests == []
    assert connect(client, "bad").headers["location"].endswith("ia=error")

    query = parse_qs(urlsplit(ok(client.post("/api/teacher/connection"))["url"]).query)
    assert query["callback_url"] == ["http://localhost/api/teacher/connection/callback"]
    back = client.get("/api/teacher/connection/callback?code=good", follow_redirects=False)
    assert back.headers["location"].endswith("/teacher?ia=conectada")
    digest = hashlib.sha256(router.requests[-1]["code_verifier"].encode()).digest()
    challenge = base64.urlsafe_b64encode(digest).decode().rstrip("=")
    assert query["code_challenge"] == [challenge]
    info = ok(client.get("/api/teacher"))
    assert info == {
        "enabled": True,
        "available": True,
        "ai": "openrouter",
        "choices": ["openrouter"],
    }
    # The key stays out of the database, which is what gets copied and shared.
    assert b"sk-or-1" not in api_config.db_path.read_bytes()

    foreign = {"origin": "https://evil.example"}
    assert client.delete("/api/teacher/connection", headers=foreign).status_code == 403
    ok(client.delete("/api/teacher/connection"))
    assert ok(client.get("/api/teacher"))["available"] is False


def test_it_answers_with_the_tools_and_remembers(
    client: TestClient, router: FakeOpenRouter
) -> None:
    import_and_analyse(client)
    connect(client)
    chat = ok(client.post("/api/teacher/chats"), 201)["chat_id"]
    shown = json.dumps({"fen": FEN, "orientation": "black"})
    router.answers = [
        stream(use("show_position", shown[:20]), {"tool_calls": [_rest(shown[20:])]}),
        stream(use("evaluate_move", '{"fen": "x", "move": "e4"}')),
        stream(use("nope", "{")),
        stream({"content": "Mira "}, {"content": "f7."}),
        stream({"content": "De nada."}),
    ]
    events = ask(client, chat, "¿Por qué?", game_id=1, ply=6)
    kinds = [e["type"] for e in events]
    assert kinds == ["tool", "board", "tool", "tool", "text", "text", "done"]
    assert events[1]["board"]["fen"] == FEN
    ask(client, chat, "Gracias", game_id=1, ply=6)

    asked = [r for r in router.requests if "messages" in r]
    assert all(model.endswith(":free") for r in asked for model in [r["model"], *r["models"]])
    assert {t["function"]["name"] for t in asked[0]["tools"]} >= {"evaluate_move", "get_move"}
    last = asked[-1]["messages"]
    assert [m["role"] for m in last[:3]] == ["system", "user", "assistant"]
    assert "<en_pantalla>" in last[1]["content"] and last[-1]["content"] == "Gracias"
    results = [m["content"] for m in last if m["role"] == "tool"]
    assert json.loads(results[0])["fen"] == FEN
    assert "FEN no válido" in results[1] and "JSON" in results[2]


def _rest(arguments: str) -> dict[str, Any]:
    return {"index": 0, "function": {"arguments": arguments}}


def test_problems_are_explained(client: TestClient, router: FakeOpenRouter) -> None:
    connect(client)
    chat = ok(client.post("/api/teacher/chats"), 201)["chat_id"]
    midway = httpx.Response(200, text='data: {"error": {"code": 429, "message": "full"}}\n\n')
    router.answers = [httpx.Response(429), midway, httpx.Response(404), stream(), stream()]
    messages = [ask(client, chat, "hola")[-1]["message"] for _ in range(4)]
    assert "gastado las preguntas" in messages[0] and messages[1] == messages[0]
    assert "privacidad" in messages[2] and "ha fallado" in messages[3]
    # A failed question leaves no trace in the conversation.
    router.answers = [stream({"content": "Hola."})]
    ask(client, chat, "hola")
    assert len(router.requests[-1]["messages"]) == 2
    router.answers = [httpx.Response(401)]
    assert "Conecta otra vez" in ask(client, chat, "hola")[-1]["message"]
    assert ok(client.get("/api/teacher"))["available"] is False


def test_another_model_answers_when_one_says_nothing(
    client: TestClient, router: FakeOpenRouter
) -> None:
    connect(client)
    chat = ok(client.post("/api/teacher/chats"), 201)["chat_id"]
    silent = {"model": MODELS[1], "choices": [{"delta": {}, "finish_reason": "length"}]}
    router.answers = [
        httpx.Response(200, text=f"data: {json.dumps(silent)}\n\n"),
        stream({"content": "Hola."}),
        httpx.Response(502),
        stream({"content": "Sigo aquí."}),
    ]
    assert ask(client, chat, "hola")[0]["text"] == "Hola."
    assert router.requests[-1]["models"] == [MODELS[0], MODELS[2]]
    assert ask(client, chat, "¿sigues?")[0]["text"] == "Sigo aquí."
    assert router.requests[-1]["models"] == list(MODELS[1:])


def test_the_player_chooses_who_answers(
    api_config: ApiConfig,  # noqa: F811
    router: FakeOpenRouter,
) -> None:
    config = replace(
        api_config,
        teacher_command=FAKE,
        http_client=lambda: httpx.Client(transport=httpx.MockTransport(router)),
        default_users={},
    )
    for client in make_client(config):
        info = ok(client.get("/api/teacher"))
        assert info["ai"] == "claude" and info["choices"] == ["claude", "openrouter"]
        old = ok(client.post("/api/teacher/chats"), 201)["chat_id"]
        assert ok(client.put("/api/teacher", json={"ai": "openrouter"}))["available"] is False
        assert client.post("/api/teacher/chats").status_code == 503
        connect(client)
        router.answers = [stream({"content": "Hola."})]
        new = ok(client.post("/api/teacher/chats"), 201)["chat_id"]
        assert ask(client, new, "hola")[0]["text"] == "Hola."
        # The conversation that was open goes on with whoever started it.
        assert ask(client, old, "hola")[-1]["type"] == "done"
        assert [r for r in router.requests if "messages" in r][1:] == []
    for client in make_client(config):  # it is remembered
        assert ok(client.get("/api/teacher"))["ai"] == "openrouter"


def test_it_never_asks_for_a_paid_model() -> None:
    assert all(model.endswith(":free") for model in MODELS)
