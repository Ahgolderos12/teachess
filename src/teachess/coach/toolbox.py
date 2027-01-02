"""The coach's tools by name, for whoever talks to a model: the MCP server that Claude Code uses
(`mcp_server.py`) and the free models (`openrouter.py`), also inside a web page.

They only give facts from SQLite and Stockfish. Nothing here depends on the MCP package.
"""

from collections.abc import Callable
from dataclasses import dataclass
from typing import Any, Literal, TypeVar

from pydantic import TypeAdapter, ValidationError
from pydantic_core import ArgsKwargs

from teachess.coach.backend import CoachBackend
from teachess.coach.tools import TOOL_DEFINITIONS, ToolInputError

DESCRIPTIONS = {tool["name"]: tool["description"] for tool in TOOL_DEFINITIONS}
GAME_ID_NOTE = " Requiere game_id (ver list_games)."
DEPTH_NOTE = (
    " Si la posición es de una partida, pasa su game_id para analizar a la misma profundidad "
    "que el análisis guardado y no contradecirlo."
)
Level = Literal["inaccuracy", "mistake", "blunder"]
Color = Literal["white", "black"]
MAX_SAID = 30  # latest things the player said, enough for a lesson
T = TypeVar("T")


class ToolFailed(Exception):  # noqa: N818 - it is an answer for the model, not a bug
    """Invalid input or a setup problem, in words the model can read."""


@dataclass(frozen=True)
class Tool:
    name: str
    description: str
    run: Callable[..., dict[str, Any]]


class Toolbox:
    def __init__(self) -> None:
        self.tools: dict[str, Tool] = {}

    def tool(self, description: str) -> Callable[[Callable[..., Any]], Callable[..., Any]]:
        def add(run: Callable[..., Any]) -> Callable[..., Any]:
            self.tools[run.__name__] = Tool(run.__name__, description, run)
            return run

        return add

    def parameters(self, name: str) -> dict[str, Any]:
        """JSON schema of the arguments."""
        return self._arguments(name).json_schema()

    def _arguments(self, name: str) -> TypeAdapter[dict[str, Any]]:
        """Checks the arguments by the function's own annotations, and calls it."""
        run: Any = self.tools[name].run
        return TypeAdapter(run)

    def call(self, name: str, arguments: dict[str, Any]) -> dict[str, Any]:
        if name not in self.tools:
            raise ToolFailed(f"No existe la herramienta {name}.")
        try:
            result = self._arguments(name).validate_python(ArgsKwargs((), arguments))
        except ValidationError as exc:
            raise ToolFailed(f"Argumentos no válidos: {exc}") from None
        return dict(result)


def coach_tools(backend: CoachBackend) -> Toolbox:
    toolbox = Toolbox()

    @toolbox.tool(
        description="Partidas importadas del jugador, de la más reciente a la más antigua."
    )
    def list_games(limit: int = 20) -> dict[str, Any]:
        return _checked(lambda: backend.list_games(limit))

    @toolbox.tool(description=DESCRIPTIONS["get_game_summary"] + GAME_ID_NOTE)
    def get_game_summary(game_id: int) -> dict[str, Any]:
        return _checked(lambda: backend.game(game_id).summary())

    @toolbox.tool(description=DESCRIPTIONS["get_critical_moments"] + GAME_ID_NOTE)
    def get_critical_moments(game_id: int, min_level: Level = "inaccuracy") -> dict[str, Any]:
        return _checked(lambda: backend.game(game_id).critical_moments(min_level))

    @toolbox.tool(description=DESCRIPTIONS["get_move"] + GAME_ID_NOTE)
    def get_move(game_id: int, move_number: int, color: Color) -> dict[str, Any]:
        return _checked(lambda: backend.game(game_id).move(move_number, color))

    @toolbox.tool(description=DESCRIPTIONS["evaluate_position"] + DEPTH_NOTE)
    def evaluate_position(fen: str, game_id: int | None = None) -> dict[str, Any]:
        def run() -> dict[str, Any]:
            with backend.engine_tools(game_id) as tools:
                return tools.evaluate_position(fen)

        return _checked(run)

    @toolbox.tool(description=DESCRIPTIONS["evaluate_move"] + DEPTH_NOTE)
    def evaluate_move(fen: str, move: str, game_id: int | None = None) -> dict[str, Any]:
        def run() -> dict[str, Any]:
            with backend.engine_tools(game_id) as tools:
                return tools.evaluate_move(fen, move)

        return _checked(run)

    @toolbox.tool(
        description=(
            "Enseña una posición (FEN) al jugador: la pone en un tablero dentro del chat "
            "de la web y devuelve un diagrama en texto para la terminal. orientation: el color "
            "del jugador, para verla desde su lado. arrow: jugada opcional (SAN o UCI) que se "
            "dibuja como flecha, por ejemplo al revelar la solución. caption: texto corto bajo "
            "el tablero (partida, jugada, reloj)."
        ),
    )
    def show_position(
        fen: str,
        orientation: Color = "white",
        arrow: str | None = None,
        caption: str | None = None,
    ) -> dict[str, Any]:
        return _checked(lambda: backend.show_position(fen, orientation, arrow, caption))

    @toolbox.tool(
        description=(
            "Diagnóstico del jugador sobre sus últimas partidas analizadas: resultados y "
            "patrones medidos (derrotas en la apertura, apuros de tiempo, errores por jugar "
            "rápido, ventajas que se escapan, fase más débil, aperturas con mal resultado), "
            "con cifras y posiciones de ejemplo. window: número de partidas recientes (5-100); "
            "si no se indica, las 20 últimas o toda la última semana si jugó más. "
            "user: jugador (por defecto, el de las partidas más recientes)."
        )
    )
    def get_player_diagnosis(window: int | None = None, user: str | None = None) -> dict[str, Any]:
        return _checked(lambda: backend.diagnosis(user, window))

    @toolbox.tool(
        description=(
            "Lo que se recuerda del jugador, en tres niveles que no hay que mezclar: `said` (lo "
            "que ha dicho él que pensaba en sus jugadas), `measured` (lo que mide el análisis) y "
            "`supposed` (suposiciones; `agrees` dice si el jugador las ha confirmado). user: "
            "jugador (por defecto, el de las partidas más recientes)."
        )
    )
    def get_player_memory(user: str | None = None) -> dict[str, Any]:
        def run() -> dict[str, Any]:
            memory = backend.memory(user)
            # A guess the player rejected must not come back in a lesson.
            kept = [s for s in memory["supposed"] if s["agrees"] is not False]
            return {**memory, "said": memory["said"][:MAX_SAID], "supposed": kept}

        return _checked(run)

    @toolbox.tool(
        description=(
            "Apunta en la memoria lo que el jugador dice que pensaba en una jugada suya de una "
            "partida analizada. Solo sus palabras, sin tu interpretación. El jugador lo ve en la "
            "página Teacher y puede cambiarlo o borrarlo."
        )
    )
    def save_player_thought(
        game_id: int, move_number: int, color: Color, text: str
    ) -> dict[str, Any]:
        return _checked(lambda: backend.add_thought(game_id, move_number, color, text))

    return toolbox


def _checked(fn: Callable[[], T]) -> T:
    try:
        return fn()
    except (ToolInputError, RuntimeError) as exc:  # RuntimeError: Stockfish not configured
        raise ToolFailed(str(exc)) from None
