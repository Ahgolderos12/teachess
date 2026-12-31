"""MCP server exposing the coach tools, so the coach can run inside Claude Code.

Claude Code is the client (the user's own subscription); this server only provides chess
facts from SQLite and Stockfish plus a `coach` prompt that starts a session on a game.
"""

from collections.abc import Callable
from functools import wraps
from typing import Any

from mcp.server.mcpserver import MCPServer
from mcp.server.mcpserver.exceptions import ToolError

from teachess.coach.backend import CoachBackend
from teachess.coach.prompts import (
    mcp_coach_prompt,
    mcp_missing_game_prompt,
    mcp_teacher_prompt,
    mcp_teacher_unavailable_prompt,
)
from teachess.coach.toolbox import ToolFailed, coach_tools
from teachess.coach.tools import ToolInputError


def build_server(backend: CoachBackend) -> MCPServer:
    server = MCPServer(
        "teachess",
        instructions=(
            "Herramientas de ajedrez de Teachess: partidas del jugador analizadas con Stockfish "
            "y consultas al motor. Los hechos ajedrecísticos salen de aquí, no del modelo. "
            "Usa el prompt `teacher` para una clase guiada por el diagnóstico del jugador, o "
            "`coach` para revisar una partida concreta."
        ),
    )

    for tool in coach_tools(backend).tools.values():
        server.tool(name=tool.name, description=tool.description)(_for_mcp(tool.run))

    @server.prompt(
        name="teacher",
        description=(
            "Clase con el profesor de Teachess: estudia tus últimas partidas y empieza la "
            "lección por lo que más te conviene trabajar."
        ),
    )
    def teacher(user: str | None = None) -> str:
        try:
            diagnosis = backend.diagnosis(user)
        except ToolInputError as exc:
            return mcp_teacher_unavailable_prompt(str(exc))
        if diagnosis["window"]["games"] == 0:
            return mcp_teacher_unavailable_prompt("no hay partidas analizadas.")
        return mcp_teacher_prompt(diagnosis)

    @server.prompt(
        name="coach",
        description="Empieza una sesión con el coach de Teachess sobre una partida analizada.",
    )
    def coach(game_id: int) -> str:
        try:
            game = backend.game(game_id)
        except ToolInputError:
            return mcp_missing_game_prompt(game_id)
        return mcp_coach_prompt(game_id, game.summary(), game.critical_moments("inaccuracy"))

    return server


def _for_mcp(run: Callable[..., dict[str, Any]]) -> Callable[..., dict[str, Any]]:
    """The same tool, with its problems as MCP errors the model can read."""

    @wraps(run)
    def tool(*args: Any, **kwargs: Any) -> dict[str, Any]:
        try:
            return run(*args, **kwargs)
        except ToolFailed as exc:
            raise ToolError(str(exc)) from None

    return tool
