"""The Teacher's AI: the player's own Claude Code, run without a terminal (`claude -p`).

It is the unmodified program the player installed and signed in to, so the answers count
towards their subscription and nobody pays per use. It is locked down: no built-in tools (no
shell, no files), none of the player's settings, only the `teachess` MCP server.

One process per question; `--resume` continues the conversation. The question goes through
stdin, never through the command line.
"""

import contextlib
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import uuid
from collections.abc import Callable, Iterator, Mapping
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from teachess.coach.agent import ParagraphPrinter
from teachess.coach.prompts import teacher_chat_system_prompt

DEFAULT_MODEL = "opus"  # Sonnet is quicker, but kept inventing reasons in the real tests
TIMEOUT_SECONDS = 240.0
FOLDER_PREFIX = "teachess-teacher-"
TOOL_PREFIX = "mcp__teachess__"
# Never passed to Claude Code: an API key would make it bill the API instead of using the
# subscription, and the session markers make it think it runs inside another Claude Code.
_DROPPED_ENV = {"ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "CLAUDECODE", "CLAUDE_PID"}
_DROPPED_PREFIXES = (
    "CLAUDE_CODE_SESSION",
    "CLAUDE_CODE_CHILD",
    "CLAUDE_CODE_MESSAGING",
    "CLAUDE_CODE_ENTRYPOINT",
)
SIGNED_OUT = (
    "Claude Code no tiene la sesión iniciada en este equipo. Ábrelo una vez, entra con tu "
    "cuenta y vuelve a preguntarme."
)
_ERRORS = {
    "authentication_failed": SIGNED_OUT,
    "oauth_org_not_allowed": SIGNED_OUT,
    "rate_limit": "Has llegado al límite de uso de tu plan de Claude. Se renueva solo: prueba "
    "más tarde. Mientras tanto tienes las preguntas preparadas y los ejercicios.",
    "overloaded": "Claude está saturado ahora mismo. Prueba en un par de minutos.",
    "server_error": "Claude ha fallado al responder. Prueba en un par de minutos.",
}


class TeacherError(Exception):
    """The Teacher could not answer; the message is for the player."""


@dataclass
class Conversation:
    """What is needed to continue a conversation, whichever AI answers."""

    id: str = field(default_factory=lambda: str(uuid.uuid4()))
    started: bool = False  # Claude Code remembers the rest by the id
    messages: list[dict[str, Any]] = field(default_factory=list)  # OpenRouter remembers nothing


def find_claude() -> str | None:
    """Claude Code, also where its installer leaves it when that folder is not in the PATH."""
    if found := shutil.which("claude"):
        return found
    local = Path.home() / ".local" / "bin" / ("claude.exe" if os.name == "nt" else "claude")
    return str(local) if local.is_file() else None


def child_env(base: Mapping[str, str]) -> dict[str, str]:
    return {
        k: v
        for k, v in base.items()
        if k not in _DROPPED_ENV and not k.startswith(_DROPPED_PREFIXES)
    }


class ClaudeCode:
    def __init__(
        self,
        db_path: Path,
        depth: int,
        model: str | None = None,
        command: list[str] | None = None,  # tests: a fake program instead of Claude Code
        timeout: float = TIMEOUT_SECONDS,
    ):
        self._db_path = db_path
        self._depth = depth
        self._model = model or DEFAULT_MODEL
        self._program = command
        self._timeout = timeout
        self._folder: Path | None = None
        self._running: set[subprocess.Popen[str]] = set()
        self._lock = threading.Lock()

    def program(self) -> list[str] | None:
        if self._program is not None:
            return self._program
        found = find_claude()
        return [found] if found else None

    @property
    def available(self) -> bool:
        return self.program() is not None

    def close(self) -> None:
        with self._lock:
            running, folder = list(self._running), self._folder
            self._folder = None
        for process in running:
            _kill(process)
        if folder is not None:
            shutil.rmtree(folder, ignore_errors=True)
            shutil.rmtree(_history(folder), ignore_errors=True)

    def ask(
        self,
        conversation: Conversation,
        text: str,
        on_text: Callable[[str], None],
        on_tool: Callable[[str], None],
        on_tool_done: Callable[[str], None],
    ) -> None:
        """Send one message and report the answer through the callbacks as it is written."""
        program = self.program()
        if program is None:
            raise TeacherError("No encuentro Claude Code en este equipo.")
        folder = self._workdir()
        try:
            process = subprocess.Popen(
                [*program, *self.arguments(folder, conversation)],
                stdin=subprocess.PIPE,
                stdout=subprocess.PIPE,
                stderr=subprocess.DEVNULL,
                cwd=folder,
                env=child_env(os.environ),
                encoding="utf-8",
                errors="replace",
                # Without it Windows opens a console window for every question.
                creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
            )
        except OSError as exc:
            raise TeacherError(f"No he podido abrir Claude Code: {exc}.") from None
        with self._lock:
            self._running.add(process)
        expired = threading.Event()

        def expire() -> None:
            expired.set()
            _kill(process)

        timer = threading.Timer(self._timeout, expire)
        timer.start()
        try:
            assert process.stdin is not None and process.stdout is not None
            with contextlib.suppress(OSError):  # it may exit without reading the question
                process.stdin.write(text)
                process.stdin.close()
            _follow(_events(process.stdout), on_text, on_tool, on_tool_done)
        except TeacherError:
            if expired.is_set():
                raise TeacherError("He tardado demasiado en responder. Inténtalo otra vez.") from (
                    None
                )
            if not conversation.started:  # the id may be half used: the next try needs another
                conversation.id = str(uuid.uuid4())
            raise
        finally:
            timer.cancel()
            _kill(process)
            with self._lock:
                self._running.discard(process)
        conversation.started = True

    def arguments(self, folder: Path, conversation: Conversation) -> list[str]:
        resume = "--resume" if conversation.started else "--session-id"
        return [
            "-p",
            "--output-format",
            "stream-json",
            "--verbose",
            "--include-partial-messages",
            "--tools",
            "",
            "--strict-mcp-config",
            "--mcp-config",
            str(folder / "mcp.json"),
            "--allowedTools",
            "mcp__teachess",
            "--permission-mode",
            "dontAsk",  # denies anything outside the allow-list without asking
            "--setting-sources",
            "",
            "--no-chrome",
            "--disable-slash-commands",
            "--system-prompt-file",
            str(folder / "teacher.md"),
            "--model",
            self._model,
            resume,
            conversation.id,
        ]

    def _workdir(self) -> Path:
        """An empty folder of its own: inside the repository Claude Code would read CLAUDE.md."""
        with self._lock:
            if self._folder is None or not self._folder.is_dir():
                folder = Path(tempfile.mkdtemp(prefix=FOLDER_PREFIX)).resolve()
                _forget_old(folder.parent)
                env = {
                    "TEACHESS_DB": str(self._db_path.resolve()),
                    "TEACHESS_DEPTH": str(self._depth),
                    "PYTHONUTF8": "1",
                }
                if engine := os.environ.get("STOCKFISH_PATH", "").strip():
                    env["STOCKFISH_PATH"] = str(Path(engine).resolve())
                server = {"command": sys.executable, "args": ["-m", "teachess", "mcp"], "env": env}
                (folder / "mcp.json").write_text(
                    json.dumps({"mcpServers": {"teachess": server}}), encoding="utf-8"
                )
                (folder / "teacher.md").write_text(teacher_chat_system_prompt(), encoding="utf-8")
                self._folder = folder
            os.utime(self._folder)  # in use: another Teachess must not take it for an old one
            return self._folder


def _history(folder: Path) -> Path:
    """Where Claude Code keeps the conversations held in `folder`, to delete them with it."""
    return _projects() / re.sub(r"[^A-Za-z0-9]", "-", str(folder))


def _projects() -> Path:
    root = Path(os.environ.get("CLAUDE_CONFIG_DIR") or Path.home() / ".claude")
    return root / "projects"


def _forget_old(temporary: Path) -> None:
    """Conversations left behind when the server was closed without stopping properly."""
    oldest = time.time() - 24 * 3600
    # Every conversation folder starts with the name of the temporary folder it was held in.
    histories = _projects().glob(f"{_history(temporary / FOLDER_PREFIX).name}*")
    for folder in [*temporary.glob(f"{FOLDER_PREFIX}*"), *histories]:
        with contextlib.suppress(OSError):
            if folder.stat().st_mtime < oldest:
                shutil.rmtree(folder, ignore_errors=True)


def _events(lines: Iterator[str]) -> Iterator[dict[str, Any]]:
    for line in lines:
        try:
            event = json.loads(line)
        except ValueError:
            continue
        if isinstance(event, dict):
            yield event


def _follow(
    events: Iterator[dict[str, Any]],
    on_text: Callable[[str], None],
    on_tool: Callable[[str], None],
    on_tool_done: Callable[[str], None],
) -> None:
    printer = ParagraphPrinter(on_text)
    tools: dict[str, str] = {}  # tool call id -> name
    error: str | None = None
    for event in events:
        kind = event.get("type")
        if kind == "stream_event":
            part = event.get("event") or {}
            block = part.get("content_block") or {}
            delta = part.get("delta") or {}
            if part.get("type") == "message_start":
                printer.new_message()
            elif block.get("type") == "tool_use":
                name = str(block.get("name", "")).removeprefix(TOOL_PREFIX)
                tools[str(block.get("id"))] = name
                on_tool(name)
            elif delta.get("type") == "text_delta":
                printer.write(delta.get("text", ""))
        elif kind == "assistant":
            error = event.get("error") or error
        elif kind == "user":
            content = (event.get("message") or {}).get("content")
            for block in content if isinstance(content, list) else []:
                if block.get("type") == "tool_result" and not block.get("is_error"):
                    on_tool_done(tools.get(str(block.get("tool_use_id")), ""))
        elif kind == "result":
            if event.get("is_error"):
                raise TeacherError(_describe(error, str(event.get("result") or "")))
            return
    raise TeacherError("Claude Code se ha cerrado sin responder. Inténtalo otra vez.")


def _describe(error: str | None, detail: str) -> str:
    if error in _ERRORS:
        return _ERRORS[error]
    return f"Claude no ha podido responder: {detail[:300]}" if detail else _ERRORS["server_error"]


def _kill(process: "subprocess.Popen[str]") -> None:
    if process.poll() is None:
        if os.name == "nt":  # also its children: the MCP server and Stockfish
            subprocess.run(
                ["taskkill", "/T", "/F", "/PID", str(process.pid)],
                capture_output=True,
                creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
            )
        else:
            process.terminate()
    with contextlib.suppress(subprocess.TimeoutExpired):
        process.wait(timeout=5)
        return
    process.kill()
