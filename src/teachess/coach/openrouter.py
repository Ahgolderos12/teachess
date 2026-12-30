"""The Teacher's AI for people without Claude: free models through OpenRouter.

Each player connects their own free OpenRouter account from the web (OAuth with PKCE), so the
questions count towards their own daily allowance and nobody pays: only models whose name ends
in `:free` are ever asked for. The tools are the ones of the `teachess` MCP server, run here.
"""

import base64
import contextlib
import hashlib
import json
import logging
import os
import secrets
import threading
import time
from collections.abc import Callable, Iterator, Sequence
from pathlib import Path
from typing import Any, NoReturn
from urllib.parse import urlencode

import anyio
import httpx
from mcp.server.mcpserver import MCPServer
from mcp.server.mcpserver.exceptions import ToolError
from mcp.types import CallToolResult

from teachess.coach.agent import ParagraphPrinter
from teachess.coach.claude_code import Conversation, TeacherError
from teachess.coach.prompts import teacher_chat_system_prompt

API = "https://openrouter.ai/api/v1"
AUTHORIZE = "https://openrouter.ai/auth"
# Best first; the next one answers when one is full or down. They change: see
# https://openrouter.ai/models?q=free (they must support tools).
MODELS = (
    "z-ai/glm-5.3:free",
    "nvidia/nemotron-3-ultra-550b-a55b:free",
    "google/gemma-4-31b-it:free",
)
MAX_TOKENS = 8000  # these models think before they write, and it counts
REASONING = {"effort": "low"}  # else thinking can use them all up and leave no answer
MAX_TOOL_ROUNDS = 5  # every round is one of the 50 free requests of the day
KEY_FILE = "openrouter.json"

DISCONNECTED = "La conexión con OpenRouter ya no vale. Conecta otra vez la IA para seguir."
_ERRORS = {
    402: "OpenRouter dice que tu cuenta no puede hacer más peticiones ahora mismo.",
    404: "OpenRouter no deja usar los modelos gratuitos con tu configuración de privacidad. "
    "Permite los modelos gratuitos en openrouter.ai/settings/privacy y vuelve a preguntarme.",
    429: "La IA gratuita está llena o has gastado las preguntas de hoy. Prueba dentro de un "
    "minuto y, si sigue igual, mañana. Mientras tanto tienes las preguntas preparadas y los "
    "ejercicios.",
}
_BROKEN = "La IA gratuita ha fallado al responder. Prueba en un par de minutos."
_TOOL_LIMIT = "Ya no puedes consultar más datos en esta respuesta. Responde con los que tienes."


_log = logging.getLogger(__name__)


class _NoAnswerError(TeacherError):
    """The model failed before writing anything: another one can still answer."""

    def __init__(self, model: str | None):
        super().__init__(_BROKEN)
        self.model = model


class OpenRouter:
    """Same interface as `ClaudeCode`, so the chat does not know which one answers."""

    def __init__(
        self,
        folder: Path,  # where the key is kept: next to the player's database, not inside it
        tools: Callable[[], MCPServer],
        http_client: Callable[[], httpx.Client],
    ):
        self._key_path = folder / KEY_FILE
        self._build_tools = tools
        self._http_client = http_client
        self._verifier: str | None = None
        self._lock = threading.Lock()
        self._server: MCPServer | None = None
        self._definitions: list[dict[str, Any]] = []

    # --- the player's account ------------------------------------------------------

    @property
    def available(self) -> bool:
        return self._key() is not None

    def authorize_url(self, callback_url: str) -> str:
        """Where the player signs in to OpenRouter and lets Teachess use their account."""
        self._verifier = secrets.token_urlsafe(48)
        digest = hashlib.sha256(self._verifier.encode()).digest()
        challenge = base64.urlsafe_b64encode(digest).decode().rstrip("=")
        query = {
            "callback_url": callback_url,
            "code_challenge": challenge,
            "code_challenge_method": "S256",
        }
        return f"{AUTHORIZE}?{urlencode(query)}"

    def connect(self, code: str) -> None:
        """Exchange the code of the callback. A code asked for by anybody else is useless here."""
        verifier, self._verifier = self._verifier, None
        if verifier is None:
            raise TeacherError("Esta conexión no se ha pedido desde Teachess.")
        body = {"code": code, "code_verifier": verifier, "code_challenge_method": "S256"}
        try:
            with self._http_client() as client:
                response = client.post(f"{API}/auth/keys", json=body)
            key = response.json().get("key") if response.is_success else None
        except (httpx.HTTPError, ValueError, AttributeError):
            key = None
        if not isinstance(key, str) or not key:
            raise TeacherError("OpenRouter no ha aceptado la conexión.")
        self._save_key(key)

    def disconnect(self) -> None:
        self._key_path.unlink(missing_ok=True)

    def _key(self) -> str | None:
        try:
            key = json.loads(self._key_path.read_text(encoding="utf-8"))["key"]
        except (OSError, ValueError, KeyError, TypeError):
            return None
        return key if isinstance(key, str) and key else None

    def _save_key(self, key: str) -> None:
        self._key_path.parent.mkdir(parents=True, exist_ok=True)
        descriptor = os.open(self._key_path, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
        with os.fdopen(descriptor, "w", encoding="utf-8") as file:
            json.dump({"key": key}, file)

    # --- the conversation ----------------------------------------------------------

    def close(self) -> None:
        """Nothing stays open between questions."""

    def ask(
        self,
        conversation: Conversation,
        text: str,
        on_text: Callable[[str], None],
        on_tool: Callable[[str], None],
        on_tool_done: Callable[[str], None],
    ) -> None:
        key = self._key()
        if key is None:
            raise TeacherError(DISCONNECTED)
        checkpoint = len(conversation.messages)
        conversation.messages.append({"role": "user", "content": text})
        printer = ParagraphPrinter(on_text)
        try:
            for round_number in range(MAX_TOOL_ROUNDS + 2):
                printer.new_message()
                answer = self._answer(key, conversation.messages, printer)
                conversation.messages.append(answer)
                calls = answer.get("tool_calls")
                if not calls:
                    return
                for call in calls:
                    name = call["function"]["name"]
                    if round_number >= MAX_TOOL_ROUNDS:
                        content, worked = _TOOL_LIMIT, False
                    else:
                        on_tool(name)
                        content, worked = self._run(name, call["function"]["arguments"])
                    if worked:
                        on_tool_done(name)
                    conversation.messages.append(
                        {"role": "tool", "tool_call_id": call["id"], "content": content}
                    )
            raise TeacherError(_BROKEN)
        except BaseException:
            del conversation.messages[checkpoint:]  # the question can be asked again
            raise

    def _answer(
        self, key: str, messages: list[dict[str, Any]], printer: ParagraphPrinter
    ) -> dict[str, Any]:
        """OpenRouter changes model by itself when one is full, but not when it says nothing."""
        try:
            return self._request(key, messages, printer, MODELS)
        except _NoAnswerError as exc:
            failed = exc.model if exc.model in MODELS else MODELS[0]
            others = tuple(model for model in MODELS if model != failed)
            return self._request(key, messages, printer, others)

    def _request(
        self,
        key: str,
        messages: list[dict[str, Any]],
        printer: ParagraphPrinter,
        models: tuple[str, ...],
    ) -> dict[str, Any]:
        """One request; writes the text as it comes and returns the whole message."""
        body = {
            "model": models[0],
            "models": list(models),
            "messages": [{"role": "system", "content": teacher_chat_system_prompt()}, *messages],
            "tools": self._tools(),
            "max_tokens": MAX_TOKENS,
            "reasoning": REASONING,
            "stream": True,
        }
        headers = {"Authorization": f"Bearer {key}", "X-Title": "Teachess"}
        try:
            with (
                self._http_client() as client,
                client.stream(
                    "POST", f"{API}/chat/completions", json=body, headers=headers
                ) as response,
            ):
                if not response.is_success:
                    self._fail(response.status_code)
                return self._read(_chunks(response.iter_lines()), printer)
        except httpx.HTTPError:
            raise TeacherError("No he podido hablar con OpenRouter. ¿Tienes internet?") from None

    def _read(self, chunks: Iterator[dict[str, Any]], printer: ParagraphPrinter) -> dict[str, Any]:
        text: list[str] = []
        calls: dict[int, dict[str, Any]] = {}
        started = time.monotonic()
        model = reason = usage = None
        for chunk in chunks:
            choice = (chunk.get("choices") or [{}])[0]
            model = chunk.get("model") or model
            reason = choice.get("finish_reason") or reason
            usage = chunk.get("usage") or usage
            if error := chunk.get("error") or choice.get("error"):
                self._fail(error.get("code") if isinstance(error, dict) else None, model, text)
            delta = choice.get("delta") or {}
            if written := delta.get("content"):
                text.append(written)
                printer.write(written)
            for part in delta.get("tool_calls") or []:
                call = calls.setdefault(
                    part.get("index", 0),
                    {"id": "", "type": "function", "function": {"name": "", "arguments": ""}},
                )
                function = part.get("function") or {}
                call["id"] = part.get("id") or call["id"]
                call["function"]["name"] = function.get("name") or call["function"]["name"]
                call["function"]["arguments"] += function.get("arguments") or ""
        # Never what was said nor the key: only what explains a failure.
        _log.info(
            "OpenRouter: model=%s finish=%s seconds=%.1f characters=%d tools=%d usage=%s",
            model,
            reason,
            time.monotonic() - started,
            sum(map(len, text)),
            len(calls),
            usage,
        )
        if not calls and not "".join(text).strip():
            raise _NoAnswerError(model)
        message: dict[str, Any] = {"role": "assistant", "content": "".join(text)}
        if calls:
            message["tool_calls"] = [calls[index] for index in sorted(calls)]
        return message

    def _fail(
        self, status: object, model: str | None = None, written: Sequence[str] = ()
    ) -> NoReturn:
        _log.warning("OpenRouter: model=%s error=%s", model, status)
        if status == 401:
            self.disconnect()
            raise TeacherError(DISCONNECTED)
        if isinstance(status, int) and status in _ERRORS:
            raise TeacherError(_ERRORS[status])
        raise TeacherError(_BROKEN) if written else _NoAnswerError(model)

    # --- tools ---------------------------------------------------------------------

    def _tools(self) -> list[dict[str, Any]]:
        with self._lock:
            if self._server is None:
                server = self._build_tools()
                self._definitions = [
                    {
                        "type": "function",
                        "function": {
                            "name": tool.name,
                            "description": tool.description or "",
                            "parameters": tool.input_schema,
                        },
                    }
                    for tool in anyio.run(server.list_tools)
                ]
                self._server = server
            return self._definitions

    def _run(self, name: str, arguments: str) -> tuple[str, bool]:
        """The result for the model, and whether it worked. Its mistakes go back to it."""
        assert self._server is not None
        try:
            parsed = json.loads(arguments or "{}")
            if not isinstance(parsed, dict):
                raise ValueError
        except ValueError:
            return "Los argumentos no son JSON válido.", False
        try:
            result = anyio.run(self._server.call_tool, name, parsed)
        except ToolError as exc:
            return str(exc), False
        if not isinstance(result, CallToolResult):
            return "La herramienta no ha respondido.", False
        if result.structured_content is not None:
            return json.dumps(result.structured_content, ensure_ascii=False), not result.is_error
        return "\n".join(getattr(part, "text", "") for part in result.content), not result.is_error


def _chunks(lines: Iterator[str]) -> Iterator[dict[str, Any]]:
    """The events of the stream; comments («: OPENROUTER PROCESSING») are skipped."""
    for line in lines:
        if not line.startswith("data:"):
            continue
        with contextlib.suppress(ValueError):  # also the last one, "[DONE]"
            chunk = json.loads(line[5:])
            if isinstance(chunk, dict):
                yield chunk
