"""Questions the Teacher answers without an LLM: fixed sentences over stored analysis.

Every chess fact comes from Stockfish's saved lines and is checked on the board; how often
something happens is counted in the player's latest games. Nothing here calls the engine.
"""

import re
from collections import Counter
from collections.abc import Sequence
from typing import Any

import chess

from teachess.engine.explain import explain_analysis
from teachess.engine.level import mistake_level
from teachess.engine.lines import VALUES, after, follow
from teachess.engine.models import MoveAnalysis
from teachess.engine.scoring import win_percent
from teachess.memory.mistakes import KINDS, Mistake, kind_of, player_mistakes
from teachess.patterns.diagnosis import PHASE_NAMES, diagnose, phase_error_rates, recent_games
from teachess.patterns.facts import GameFacts
from teachess.report.builder import best_line_san, line_san, mover

OFTEN_GAMES = 3  # from this many games on, a mistake is a habit
MAX_EXAMPLES = 3

# {"text": str, "examples": [...], "own_moves": [...]}: the last, the unnumbered moves of the
# text played by the side that made the move asked about; any other one is its rival's.
Answer = dict[str, Any]
_SAN = re.compile(r"\b(?:[KQRBN][a-h]?[1-8]?x?[a-h][1-8]|[a-h](?:x[a-h])?[18]=[QRBN])[+#]?")


def move_questions(move: MoveAnalysis, by_user: bool) -> list[dict[str, str]]:
    """What can be asked about a move, most useful first."""
    if move.classification != "ok":
        questions = [("why", f"¿Por qué falla {move.san}?")]
        if by_user:
            if _has_better(move):
                questions.append(("best", f"¿Para qué servía {move.best_move_san}?"))
            questions.append(("often", "¿Me pasa a menudo?"))
        elif move.eval_after.pv:
            questions.append(("punish", "¿Cómo se aprovechaba?"))
    else:
        questions = [("quality", f"¿Era {move.san} la mejor?")]
        if move.eval_after.pv:
            questions.append(("next", "¿Qué esperaba Stockfish después?"))
    return [{"id": key, "text": text} for key, text in questions]


def answer_move(question: str, move: MoveAnalysis, game: GameFacts) -> Answer | None:
    """Answer to any question of `move_questions` except "often"; None if it does not apply."""
    by_user = mover(move) == (game.stored.game.user_color == "white")
    if question not in {q["id"] for q in move_questions(move, by_user)}:
        return None
    if question == "why":
        text, extra = _why(move, game if by_user else None), ""
    elif question == "best":
        text, extra = _best(move)
    elif question == "quality":
        text, extra = _quality(move), ""
    else:
        text, extra = _reply(move, question), ""
    return {**_answer(text), "own_moves": _own_moves(move, extra)}


def _own_moves(move: MoveAnalysis, extra: str) -> list[str]:
    """Moves an answer names that belong to whoever made `move`."""
    own = [move.san, move.best_move_san or "", extra]
    explanation = explain_analysis(move)
    if explanation is not None and explanation.reveals_best:  # it tells the mover's own line
        own += _SAN.findall(explanation.text)
    return sorted({san for san in own if san})


def answer_often(game_id: int, move: MoveAnalysis, games: Sequence[GameFacts]) -> Answer:
    """How often the player fails like this. `games` newest first."""
    recent = recent_games(list(games))
    kind = kind_of(move)
    if kind is None:
        return _by_phase(move, recent)
    every = player_mistakes(recent)
    hits = [m for m in every if m.kind == kind]
    where = {m.facts.game_id for m in hits}
    others = [m for m in hits if (m.facts.game_id, m.move.ply) != (game_id, move.ply)]
    window = f"tus últimas {len(recent)} partidas" if len(recent) > 1 else "tu última partida"
    if not others:
        return _answer(f"No. En {window} no aparece otro fallo como este: {KINDS[kind]}.")
    count = f"{len(hits)} de tus {len(every)} fallos, en {_games(len(where))}"
    opening = "Sí" if len(where) >= OFTEN_GAMES else "Alguna vez"
    return _answer(f"{opening}. En {window}, {KINDS[kind]} explica {count}.", others)


def general_answers(facts: list[GameFacts]) -> list[dict[str, Any]]:
    """Questions about the player's chess, for the screens without a move in view."""
    recent = recent_games(facts)
    if not recent:
        return []
    result = []
    findings = diagnose(facts)["findings"]
    if findings:
        first = findings[0]
        result.append(
            {
                "id": "focus",
                "text": "¿Qué me conviene trabajar?",
                "answer": _answer(f"{first['summary']} {first['lesson']}"),
            }
        )
    counted = [m for m in player_mistakes(recent) if m.kind]
    if counted:
        kind, count = Counter(m.kind for m in counted).most_common(1)[0]
        hits = [m for m in counted if m.kind == kind]
        where = len({m.facts.game_id for m in hits})
        result.append(
            {
                "id": "repeated",
                "text": "¿Qué error repito más?",
                "answer": _answer(
                    f"Lo que más se repite es {KINDS[kind or '']}: {count} veces en "
                    f"{_games(where)}."
                    if count > 1
                    else f"De momento solo he visto uno: {KINDS[kind or '']}.",
                    hits,
                ),
            }
        )
    rates = phase_error_rates(recent)
    parts = [
        f"{_decimal(rate['serious_per_100'])} en {PHASE_NAMES[phase]}"
        for phase, rate in rates.items()
        if rate["serious_per_100"] is not None
    ]
    result.append(
        {
            "id": "phases",
            "text": "¿En qué fase fallo más?",
            "answer": _answer(f"Errores graves cada 100 jugadas tuyas: {', '.join(parts)}."),
        }
    )
    return result


# --- answers about one move ------------------------------------------------------


def _why(move: MoveAnalysis, game: GameFacts | None) -> str:
    explanation = explain_analysis(move)
    if explanation is None:
        return "El análisis no guarda un motivo concreto."
    level = mistake_level(move, explanation, game.user_elo) if game else None
    note = {
        "visible": " Con tu nivel, esta podías verla.",
        "reach": " Está un poco por encima de tu nivel: difícil, pero a tu alcance.",
        "hard": " Es difícil de ver con tu nivel, así que no te preocupes demasiado.",
        None: "",
    }[level]
    return explanation.text + note


def _best(move: MoveAnalysis) -> tuple[str, str]:
    """The answer and the mover's capture it ends with, if any."""
    best = move.best_move_san
    before, now = _own_win(move, before=True), _own_win(move, before=False)
    parts = [
        f"{best} era la jugada de Stockfish: mantenía tu probabilidad de ganar en el "
        f"{before:.0f} %, y con {move.san} bajó al {now:.0f} %."
    ]
    capture = ""
    explanation = explain_analysis(move)
    board = chess.Board(move.fen_before)
    if explanation is not None and explanation.reveals_best:
        parts.append(explanation.text)
    elif (stops := _stops_reply(board, move)) is not None:
        parts.append(stops[0])
        capture = stops[1]
    if follow(board, move.eval_before.pv).net >= 1:
        parts.append("Siguiendo su línea, además ganas material.")
    parts.append(f"La idea seguía así: {best_line_san(move)}.")
    return " ".join(parts), capture


def _stops_reply(board: chess.Board, move: MoveAnalysis) -> tuple[str, str] | None:
    """What the best move does against the reply that punishes the move played.

    With it, the capture that answers that reply ("" if there is none).
    """
    if not move.eval_after.pv or move.eval_before.best_move is None:
        return None
    reply = chess.Move.from_uci(move.eval_after.pv[0])
    played = after(board, chess.Move.from_uci(move.uci))
    if not played.is_legal(reply):
        return None
    san = played.san(reply)
    better = after(board, chess.Move.from_uci(move.eval_before.best_move))
    if not better.is_legal(reply):
        if better.is_check():
            return f"Da jaque, así que el rival no tiene tiempo para {san}.", ""
        return f"Después de {move.best_move_san}, el rival no puede jugar {san}.", ""
    piece = better.piece_type_at(reply.from_square)
    answered = after(better, reply)
    worth = VALUES[piece or chess.PAWN]
    takers = [
        m
        for m in answered.legal_moves
        if m.to_square == reply.to_square
        and VALUES[answered.piece_type_at(m.from_square) or chess.KING] < worth
    ]
    if not takers:
        return None
    capture = answered.san(takers[0])
    return f"Si el rival juega entonces {san}, puedes capturar con {capture}.", capture


def _quality(move: MoveAnalysis) -> str:
    if not _has_better(move):
        return f"Sí, {move.san} es la primera opción de Stockfish."
    if move.win_loss < 2:
        return f"Casi igual: Stockfish prefería {move.best_move_san}, pero no se pierde nada."
    return (
        f"Es buena. Stockfish prefería {move.best_move_san}, pero la diferencia es de "
        f"{move.win_loss:.0f} puntos de probabilidad de ganar."
    )


def _reply(move: MoveAnalysis, question: str) -> str:
    fen = after(chess.Board(move.fen_before), chess.Move.from_uci(move.uci)).fen()
    line = line_san(fen, move.eval_after.pv)
    verb = "Lo mejor era seguir con" if question == "punish" else "La línea que esperaba es"
    return f"{verb} {line}."


def _by_phase(move: MoveAnalysis, recent: Sequence[GameFacts]) -> Answer:
    rate = phase_error_rates(list(recent))[move.phase]["serious_per_100"]
    text = "Este fallo no tiene un motivo concreto con el que compararlo."
    if rate is not None:
        text += (
            f" En {PHASE_NAMES[move.phase]} cometes {_decimal(rate)} errores graves cada 100 "
            "jugadas."
        )
    return _answer(text)


def _has_better(move: MoveAnalysis) -> bool:
    return move.best_move_san is not None and move.eval_before.best_move not in (None, move.uci)


def _own_win(move: MoveAnalysis, *, before: bool) -> float:
    white = win_percent(move.eval_before if before else move.eval_after)
    return white if mover(move) == chess.WHITE else 100 - white


def _answer(text: str, examples: Sequence[Mistake] = ()) -> Answer:
    return {"text": text, "examples": [m.to_dict() for m in examples[:MAX_EXAMPLES]]}


def _games(count: int) -> str:
    return "1 partida" if count == 1 else f"{count} partidas"


def _decimal(value: float) -> str:
    return f"{value:.1f}".replace(".", ",")
