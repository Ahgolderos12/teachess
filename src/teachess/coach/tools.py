"""Coach tools: chess facts from the database and Stockfish, never from the LLM.

Handlers are plain Python and know nothing about the LLM. Every FEN and move is validated
with python-chess; invalid input raises ToolInputError, which the agent reports back to the
model as an error result so it can correct itself.
"""

import json
from collections.abc import Callable, Sequence
from dataclasses import dataclass
from typing import Any

import chess

from teachess.engine.badges import move_badge
from teachess.engine.created import tactics_to_draw
from teachess.engine.explain import explain_analysis, explain_move
from teachess.engine.lines import VALUES, piece_name
from teachess.engine.models import Classification, Engine, MoveAnalysis
from teachess.engine.position import position_problems
from teachess.engine.scoring import (
    ACCEPTABLE_WIN,
    accuracy_loss,
    classify,
    cp_loss,
    move_accuracy,
    win_loss,
    win_percent,
)
from teachess.report.builder import (
    GameReport,
    best_line_san,
    format_eval,
    line_san,
    move_label,
    mover,
    opening_name,
)

MAX_LINE_PLIES = 5  # explanations use short lines, not long engine variations
MAX_FACT_PLIES = 16  # further only to finish an exchange

LEVELS: tuple[Classification, ...] = ("inaccuracy", "mistake", "blunder")
_LEVEL_RANK: dict[str, int] = {level: rank for rank, level in enumerate(LEVELS)}

TOOL_DEFINITIONS: list[dict[str, Any]] = [
    {
        "name": "get_game_summary",
        "description": (
            "Datos generales de la partida de esta sesión: jugadores, color del usuario, "
            "resultado, fecha, ritmo, apertura, ACPL y recuento de errores del usuario."
        ),
        "strict": True,
        "input_schema": {"type": "object", "properties": {}, "additionalProperties": False},
    },
    {
        "name": "get_critical_moments",
        "description": (
            "Jugadas del usuario clasificadas por el motor como imprecisión, error o error "
            "grave (desde el nivel mínimo indicado), con la mejor jugada, evaluaciones, pérdida "
            "de probabilidad de victoria y una línea corta del motor."
        ),
        "strict": True,
        "input_schema": {
            "type": "object",
            "properties": {
                "min_level": {
                    "type": "string",
                    "enum": list(LEVELS),
                    "description": "Nivel mínimo: inaccuracy, mistake o blunder.",
                }
            },
            "required": ["min_level"],
            "additionalProperties": False,
        },
    },
    {
        "name": "get_move",
        "description": (
            "Análisis del motor de una jugada concreta de la partida (del usuario o del rival): "
            "FEN previa, mejor jugada, evaluaciones antes y después, pérdida y línea corta."
        ),
        "strict": True,
        "input_schema": {
            "type": "object",
            "properties": {
                "move_number": {"type": "integer", "description": "Número de jugada (1, 2, …)."},
                "color": {"type": "string", "enum": ["white", "black"]},
            },
            "required": ["move_number", "color"],
            "additionalProperties": False,
        },
    },
    {
        "name": "evaluate_position",
        "description": (
            "Evalúa con Stockfish una posición dada en FEN: evaluación, probabilidad de victoria "
            "de las blancas, mejor jugada y línea corta."
        ),
        "strict": True,
        "input_schema": {
            "type": "object",
            "properties": {"fen": {"type": "string", "description": "Posición en FEN."}},
            "required": ["fen"],
            "additionalProperties": False,
        },
    },
    {
        "name": "evaluate_move",
        "description": (
            "Evalúa con Stockfish una jugada hipotética en una posición (preguntas del tipo "
            "«¿y si hubiera jugado…?»): evaluación tras la jugada, comparación con la mejor, "
            "clasificación y la mejor respuesta del rival."
        ),
        "strict": True,
        "input_schema": {
            "type": "object",
            "properties": {
                "fen": {"type": "string", "description": "Posición en FEN antes de la jugada."},
                "move": {"type": "string", "description": "Jugada en SAN (Nf3) o UCI (g1f3)."},
            },
            "required": ["fen", "move"],
            "additionalProperties": False,
        },
    },
]


class ToolInputError(ValueError):
    """Invalid tool input; the message is shown to the model so it can correct itself."""


@dataclass(frozen=True)
class ToolResult:
    content: str  # JSON
    is_error: bool = False


class CoachToolbox:
    """All coach tools bound to one analysed game (used by the API coach)."""

    def __init__(self, report: GameReport, moves: list[MoveAnalysis], engine: Engine, depth: int):
        self.game = GameTools(report, moves)
        self.engine = EngineTools(engine, depth)
        self._handlers: dict[str, Callable[[dict[str, Any]], dict[str, Any]]] = {
            "get_game_summary": lambda _: self.game.summary(),
            "get_critical_moments": lambda args: self.game.critical_moments(args["min_level"]),
            "get_move": lambda args: self.game.move(args["move_number"], args["color"]),
            "evaluate_position": lambda args: self.engine.evaluate_position(args["fen"]),
            "evaluate_move": lambda args: self.engine.evaluate_move(args["fen"], args["move"]),
        }

    def game_summary(self) -> dict[str, Any]:
        return self.game.summary()

    def critical_moments(self, min_level: str) -> dict[str, Any]:
        return self.game.critical_moments(min_level)

    def run(self, name: str, arguments: object) -> ToolResult:
        """Execute a tool call coming from the model. Never raises for bad input."""
        handler = self._handlers.get(name)
        if handler is None:
            return _error(f"Herramienta desconocida: {name}.")
        if not isinstance(arguments, dict):
            return _error("La entrada de la herramienta debe ser un objeto JSON.")
        try:
            return ToolResult(json.dumps(handler(arguments), ensure_ascii=False))
        except KeyError as exc:
            return _error(f"Falta el campo obligatorio {exc}.")
        except ToolInputError as exc:
            return _error(str(exc))


class GameTools:
    """Stored analysis of one game: no engine calls."""

    def __init__(self, report: GameReport, moves: list[MoveAnalysis]):
        self._report = report
        self._moves = moves

    def summary(self) -> dict[str, Any]:
        stored = self._report.stored
        game = stored.game
        counts = self._report.counts
        return {
            "white": game.white,
            "black": game.black,
            "user_color": game.user_color,
            "result": game.result,
            "played_at": game.played_at,
            "time_control": game.time_control,
            "platform": game.platform,
            "opening": opening_name(game.pgn),
            "user_moves": len(self._report.user_moves),
            "user_acpl": None if self._report.acpl is None else round(self._report.acpl),
            "user_mistakes": {level: counts[level] for level in LEVELS},
            "analysis_depth": stored.analyzed_depth,
        }

    def critical_moments(self, min_level: str) -> dict[str, Any]:
        threshold = _LEVEL_RANK.get(min_level)
        if threshold is None:
            raise ToolInputError(f"min_level debe ser uno de: {', '.join(LEVELS)}.")
        moments = [
            self._describe(m)
            for m in self._report.mistakes
            if _LEVEL_RANK[m.classification] >= threshold
        ]
        return {"min_level": min_level, "moments": moments}

    def move(self, move_number: int, color: str) -> dict[str, Any]:
        if color not in ("white", "black"):
            raise ToolInputError("color debe ser white o black.")
        if not isinstance(move_number, int) or move_number < 1:
            raise ToolInputError("move_number debe ser un entero positivo.")
        ply = (move_number - 1) * 2 + (1 if color == "white" else 2)
        found = next((m for m in self._moves if m.ply == ply), None)
        if found is None:
            last = self._moves[-1] if self._moves else None
            limit = move_label(last) + last.san if last else "ninguna"
            raise ToolInputError(f"Esa jugada no existe en la partida (última: {limit}).")
        board = chess.Board(found.fen_before)
        return {
            **self._describe(found),
            **move_facts(board, chess.Move.from_uci(found.uci)),
            "played_line_facts": line_facts(board, (found.uci, *found.eval_after.pv)),
            "best_line_facts": line_facts(board, found.eval_before.pv),
        }

    def _describe(self, m: MoveAnalysis) -> dict[str, Any]:
        user_turn = chess.WHITE if self._report.stored.game.user_color == "white" else chess.BLACK
        explanation = explain_analysis(m)
        return {
            "move": f"{move_label(m)}{m.san}",
            "played_by": "user" if mover(m) == user_turn else "opponent",
            "fen_before": m.fen_before,
            "best_move": m.best_move_san,
            "eval_before": format_eval(m.eval_before),
            "eval_after": format_eval(m.eval_after),
            "win_loss_pct": round(m.win_loss, 1),
            "cp_loss": m.cp_loss,
            "classification": m.classification,
            "explanation": explanation.to_dict(marks=False) if explanation else None,
            "phase": m.phase,
            "engine_line": best_line_san(m, MAX_LINE_PLIES),
            "clock_seconds": m.clock_seconds,
        }


class EngineTools:
    """Stockfish queries on arbitrary positions, independent of any game."""

    def __init__(self, engine: Engine, depth: int):
        self._engine = engine
        self._depth = depth

    def evaluate_position(self, fen: str) -> dict[str, Any]:
        board = _parse_fen(fen)
        result: dict[str, Any] = {"fen": board.fen(), "side_to_move": _color(board.turn)}
        if board.is_game_over():
            outcome = board.outcome()
            assert outcome is not None
            return {**result, "game_over": True, "result": outcome.result()}
        evaluation = self._engine.analyse(board, self._depth)
        best = chess.Move.from_uci(evaluation.best_move) if evaluation.best_move else None
        return {
            **result,
            "eval": format_eval(evaluation),
            "white_win_pct": round(win_percent(evaluation), 1),
            "best_move": board.san(best) if best and board.is_legal(best) else None,
            "engine_line": line_san(board.fen(), evaluation.pv, MAX_LINE_PLIES),
            "line_facts": line_facts(board, evaluation.pv),
            **position_facts(board),
            "depth": evaluation.depth,
        }

    def evaluate_move(self, fen: str, move_text: str, *, marks: bool = False) -> dict[str, Any]:
        """`marks` adds what the web draws on the board, which is only noise for the LLM."""
        board = _parse_fen(fen)
        if board.is_game_over():
            raise ToolInputError("La partida ya ha terminado en esa posición.")
        move = _parse_move(board, move_text)
        before = self._engine.analyse(board, self._depth)
        played_best = move.uci() == before.best_move
        san = board.san(move)
        best = chess.Move.from_uci(before.best_move) if before.best_move else None
        best_san = board.san(best) if best and board.is_legal(best) else None
        mover_color = board.turn
        board_before = board.copy(stack=False)
        board.push(move)
        after = self._engine.analyse(board, self._depth)
        drop = 0.0 if played_best else win_loss(before, after, mover_color)
        explanation = explain_move(board_before, move, before, after, drop)
        created = (
            tactics_to_draw(board_before, move, good=classify(drop) == "ok") if marks else None
        )
        return {
            "move": san,
            "best_move": best_san,
            "is_best": played_best,
            "eval_before": format_eval(before),
            "eval_after": format_eval(after),
            "win_loss_pct": round(drop, 1),
            "cp_loss": 0 if played_best else cp_loss(before, after, mover_color),
            "classification": classify(drop),
            "acceptable": drop < ACCEPTABLE_WIN,
            "badge": move_badge(board_before, move, before, after, drop),
            "explanation": explanation.to_dict(marks=marks) if explanation else None,
            **(
                {
                    "created": created.to_dict() if created else None,
                    "accuracy": round(move_accuracy(accuracy_loss(before, drop, mover_color)), 1),
                    "white_win_pct_before": round(win_percent(before), 1),
                    "white_win_pct_after": round(win_percent(after), 1),
                    "best_move_uci": before.best_move if best_san else None,
                }
                if marks
                else {}
            ),
            "fen_after": board.fen(),
            "best_reply_line": line_san(board.fen(), after.pv, MAX_LINE_PLIES),
            "material_before": material(board_before),
            **move_facts(board_before, move),
            "line_facts": line_facts(board_before, (move.uci(), *after.pv)),
            "depth": after.depth,
        }


def show_position(fen: str, orientation: str = "white", arrow: str | None = None) -> dict[str, Any]:
    """Text diagram of a position, for clients without a board (e.g. a terminal).

    `arrow` is an optional legal move (SAN or UCI) to draw on graphical boards.
    """
    if orientation not in ("white", "black"):
        raise ToolInputError("orientation debe ser white o black.")
    board = _parse_fen(fen)
    result: dict[str, Any] = {
        "fen": board.fen(),
        "side_to_move": _color(board.turn),
        "orientation": orientation,
        "arrow": None,
        "diagram": board_diagram(board, chess.WHITE if orientation == "white" else chess.BLACK),
        "legend": "Mayúsculas: blancas; minúsculas: negras (K rey, Q dama, R torre, B alfil, "
        "N caballo, P peón); punto: casilla vacía. Si muestras el diagrama, cópialo tal cual, "
        "sin reordenar filas ni columnas.",
    }
    if arrow:
        move = _parse_move(board, arrow)
        result["arrow"] = {"uci": move.uci(), "san": board.san(move)}
    return result


def board_diagram(board: chess.Board, orientation: chess.Color = chess.WHITE) -> str:
    """ASCII board with rank and file labels, seen from `orientation`."""
    ranks = range(7, -1, -1) if orientation == chess.WHITE else range(8)
    files = list(range(8)) if orientation == chess.WHITE else list(range(7, -1, -1))
    lines = []
    for rank in ranks:
        cells = []
        for file in files:
            piece = board.piece_at(chess.square(file, rank))
            cells.append(piece.symbol() if piece else ".")
        lines.append(f"{rank + 1}  {' '.join(cells)}")
    lines.append("   " + " ".join(chess.FILE_NAMES[f] for f in files))
    return "\n".join(lines)


def position_facts(board: chess.Board) -> dict[str, Any]:
    """What a language model gets wrong when it reads a FEN by itself."""
    return {
        "legal_moves": [board.san(move) for move in board.legal_moves],
        "material": material(board),
    }


def material(board: chess.Board) -> str:
    white, black = (
        sum(value * len(board.pieces(piece, color)) for piece, value in VALUES.items())
        for color in chess.COLORS
    )
    if white == black:
        return "igualado"
    return f"{'blancas' if white > black else 'negras'} +{abs(white - black)}"


def _exchange_goes_on(board: chess.Board, moves: Sequence[str]) -> bool:
    """Whether one of the next moves captures: a check can come before taking back."""
    ahead = board.copy(stack=False)
    for uci in moves:
        move = chess.Move.from_uci(uci)
        if not ahead.is_legal(move):
            return False
        if ahead.is_capture(move):
            return True
        ahead.push(move)
    return False


def move_facts(board: chess.Board, move: chess.Move) -> dict[str, Any]:
    """What a move changes on the board: the rival's checks and the mover's attacked pieces."""
    after = board.copy(stack=False)
    after.push(move)
    before = board.copy(stack=False)
    in_check = before.is_check()
    before.push(chess.Move.null())  # what the rival could do if it were their turn
    already = set() if in_check else _checks(before)
    now = _checks(after)
    return {
        "rival_checks_already_possible": sorted(now & already),
        "rival_checks_new": sorted(now - already),
        "own_attacked_before": _attacked(board, board.turn),
        "own_attacked_after": _attacked(after, board.turn),
    }


def _checks(board: chess.Board) -> set[str]:
    checks = (move for move in board.legal_moves if board.gives_check(move))
    return {board.san(move).rstrip("+#") for move in checks}


def _attacked(board: chess.Board, color: chess.Color) -> list[dict[str, Any]]:
    """Pieces of `color` under attack, with who attacks and who defends each one."""

    def names(squares: chess.SquareSet) -> list[str]:
        return [piece_name(piece, s) for s in squares if (piece := board.piece_type_at(s))]

    return [
        {
            "piece": piece_name(piece.piece_type, square),
            "attacked_by": names(board.attackers(not color, square)),
            "defended_by": names(board.attackers(color, square)),
        }
        for square, piece in board.piece_map().items()
        if piece.color == color
        and piece.piece_type != chess.KING
        and board.is_attacked_by(not color, square)
    ]


def line_facts(board: chess.Board, line: Sequence[str]) -> list[dict[str, Any]]:
    """What each move of a line attacks and the balance after it, so nobody has to guess."""
    end = board.copy(stack=False)
    facts = []
    for index, uci in enumerate(line[:MAX_FACT_PLIES]):
        move = chess.Move.from_uci(uci)
        if not end.is_legal(move):
            break
        # Never stop in the middle of an exchange: the balance would mislead.
        if index > MAX_LINE_PLIES and not _exchange_goes_on(end, line[index : index + 2]):
            break
        san = end.variation_san([move])
        end.push(move)
        rivals = end.occupied_co[end.turn]
        targets = chess.SquareSet(end.attacks_mask(move.to_square) & rivals)
        attacked = [(end.piece_type_at(square), square) for square in targets]
        facts.append(
            {
                "move": san,
                "attacks": [piece_name(piece, square) for piece, square in attacked if piece],
                "material": material(end),
            }
        )
    return facts


def _error(message: str) -> ToolResult:
    return ToolResult(json.dumps({"error": message}, ensure_ascii=False), is_error=True)


def _parse_fen(fen: str) -> chess.Board:
    if not isinstance(fen, str):
        raise ToolInputError("fen debe ser un texto.")
    try:
        board = chess.Board(fen.strip())
    except ValueError as exc:
        raise ToolInputError(f"FEN no válido: {exc}.") from None
    if problems := position_problems(board):
        raise ToolInputError(f"La posición no es legal. {' '.join(problems)}")
    return board


def _parse_move(board: chess.Board, text: str) -> chess.Move:
    if not isinstance(text, str) or not text.strip():
        raise ToolInputError("move debe ser una jugada en SAN o UCI.")
    text = text.strip()
    try:
        return board.parse_san(text)
    except ValueError:
        pass
    try:
        move = chess.Move.from_uci(text)
    except ValueError:
        move = None
    if move is not None and board.is_legal(move):
        return move
    legal = ", ".join(board.san(m) for m in board.legal_moves)
    raise ToolInputError(f"Jugada ilegal o ambigua: {text}. Jugadas legales: {legal}.")


def _color(color: chess.Color) -> str:
    return "white" if color == chess.WHITE else "black"
