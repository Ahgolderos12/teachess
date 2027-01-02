"""Conversations with the Teacher in the web, answered by the player's own AI: their
Claude Code, or free models through their OpenRouter account.

Every message says what the player has on screen, so «¿por qué es mala?» needs no context.
Answers are streamed with the same events as the paid coach (`coach_sessions.py`), plus
`board`: a position the Teacher shows inside the conversation.
"""

import json
import queue
import threading
import uuid
from collections import OrderedDict
from collections.abc import Callable, Iterator, Mapping
from dataclasses import dataclass, field
from typing import Any, Protocol

import chess

from teachess.api.coach_sessions import DONE, SessionBusyError, SessionNotFoundError, sse
from teachess.coach.backend import CoachBackend
from teachess.coach.claude_code import Conversation, TeacherError
from teachess.coach.tools import ToolInputError, position_facts

MAX_CONVERSATIONS = 20


@dataclass(frozen=True)
class Screen:
    """The move of a game the player is looking at."""

    game_id: int
    ply: int
    unsolved: bool = False  # an exercise: the answer must stay secret


class TeacherAI(Protocol):
    @property
    def available(self) -> bool: ...

    def close(self) -> None: ...

    def ask(
        self,
        conversation: Conversation,
        text: str,
        on_text: Callable[[str], None],
        on_tool: Callable[[str], None],
        on_tool_done: Callable[[str], None],
    ) -> None: ...


@dataclass
class _Chat:
    ai: TeacherAI  # a conversation stays with whoever started it
    conversation: Conversation = field(default_factory=Conversation)
    screen: Screen | None = None  # what the Teacher was last told
    busy: threading.Lock = field(default_factory=threading.Lock)


class TeacherChat:
    def __init__(
        self,
        backend: CoachBackend,
        ais: Mapping[str, TeacherAI],
        threads: bool = True,
        once: Callable[[tuple[str, ...], Callable[[], Any]], Any] = lambda _, step: step(),
    ):
        self._threads = threads  # a page has none: there the answer comes all at once
        self._once = once
        self._backend = backend
        self._ais = ais
        self._chats: OrderedDict[str, _Chat] = OrderedDict()
        self._lock = threading.Lock()

    def close(self) -> None:
        for ai in self._ais.values():
            ai.close()

    def create(self, ai: str) -> str:
        chat_id = uuid.uuid4().hex
        with self._lock:
            self._chats[chat_id] = _Chat(self._ais[ai])
            while len(self._chats) > MAX_CONVERSATIONS:
                self._chats.popitem(last=False)
        return chat_id

    def ask(self, chat_id: str, text: str, screen: Screen | None) -> Iterator[str]:
        """Start answering `text`; returns the SSE stream of the answer."""
        with self._lock:
            chat = self._chats.get(chat_id)
            if chat is not None:
                self._chats.move_to_end(chat_id)
        if chat is None:
            raise SessionNotFoundError
        if not chat.busy.acquire(blocking=False):
            raise SessionBusyError
        events: queue.Queue[object] = queue.Queue()
        if self._threads:
            threading.Thread(
                target=self._answer, args=(chat, text, screen, events), daemon=True, name="teacher"
            ).start()
        else:
            self._answer(chat, text, screen, events)
        return sse(events)

    def _answer(
        self, chat: _Chat, text: str, screen: Screen | None, events: "queue.Queue[object]"
    ) -> None:
        boards = 0

        def tool_done(name: str) -> None:
            nonlocal boards
            if name == "show_position":
                boards += 1
                board = self._once(("board", str(boards)), self._backend.teacher_board)
                events.put({"type": "board", "board": board})

        try:
            chat.ai.ask(
                chat.conversation,
                # Once: a tool may change what is known of the move on screen.
                self._once(("question",), lambda: self._message(chat, text, screen)),
                on_text=lambda chunk: events.put({"type": "text", "text": chunk}),
                on_tool=lambda name: events.put({"type": "tool", "name": name}),
                on_tool_done=tool_done,
            )
            chat.screen = screen
            events.put({"type": "done", "refused": False, "truncated": False})
        except TeacherError as exc:
            events.put({"type": "error", "message": str(exc)})
        except Exception as exc:  # noqa: BLE001 - reported to the browser, never lost
            events.put({"type": "error", "message": f"Error inesperado del Teacher: {exc}"})
        finally:
            chat.busy.release()
            events.put(DONE)

    def _message(self, chat: _Chat, text: str, screen: Screen | None) -> str:
        if screen == chat.screen:
            return text
        seen = self._describe(screen) if screen else {"nota": "Ya no mira ninguna jugada."}
        return (
            "<en_pantalla>\n" + json.dumps(seen, ensure_ascii=False) + "\n</en_pantalla>\n\n" + text
        )

    def _describe(self, screen: Screen) -> dict[str, Any]:
        """The engine's data of what is on screen, so most questions need no tool."""
        try:
            if screen.unsolved:
                exercise = self._backend.exercise_for_teacher(screen.game_id, screen.ply)
                return {
                    "ejercicio_sin_resolver": True,
                    "game_id": screen.game_id,
                    "move_number": (screen.ply + 1) // 2,
                    **exercise,
                }
            game = self._backend.game(screen.game_id)
            asked = self._backend.move_questions(screen.game_id, screen.ply)
            color = "white" if screen.ply % 2 else "black"
            move = game.move((screen.ply + 1) // 2, color)
        except ToolInputError as exc:
            return {"nota": str(exc)}
        return {
            "game_id": screen.game_id,
            "partida": game.summary(),
            "jugada": move,
            "antes_de_la_jugada": position_facts(chess.Board(move["fen_before"])),
            "dijo_que_pensaba": asked["thought"],
        }
