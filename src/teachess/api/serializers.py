"""JSON shapes the web consumes. Chess facts come from stored analysis, never computed here."""

import io
from typing import Any, Literal

import chess
import chess.pgn

from teachess.db.repository import StoredGame
from teachess.engine.badges import analysis_badge
from teachess.engine.book import book_exit
from teachess.engine.created import tactics_to_draw
from teachess.engine.explain import explain_analysis
from teachess.engine.level import mistake_level
from teachess.engine.models import MoveAnalysis, PositionEval
from teachess.engine.scoring import (
    accuracy,
    game_rating,
    game_rating_losses,
    move_accuracy,
    played_loss,
    win_percent,
)
from teachess.report.builder import (
    ERROR_CLASSES,
    PHASES,
    GameReport,
    UserReport,
    best_line_san,
    format_eval,
    move_label,
    mover,
    opening_name,
    ratings,
)

UserResult = Literal["win", "loss", "draw", "unknown"]
LINE_PLIES = 5


def user_result(stored: StoredGame) -> UserResult:
    result = stored.game.result
    if result == "1/2-1/2":
        return "draw"
    if result not in ("1-0", "0-1"):
        return "unknown"
    won = "1-0" if stored.game.user_color == "white" else "0-1"
    return "win" if result == won else "loss"


def game_row(stored: StoredGame, report: GameReport | None) -> dict[str, Any]:
    game = stored.game
    white_elo, black_elo = ratings(game.pgn)
    as_white = game.user_color == "white"
    return {
        "id": stored.id,
        "platform": game.platform,
        "username": game.username,
        "white": game.white,
        "black": game.black,
        "opponent": game.black if game.user_color == "white" else game.white,
        "user_color": game.user_color,
        "user_elo": white_elo if as_white else black_elo,
        "opponent_elo": black_elo if as_white else white_elo,
        "result": game.result,
        "user_result": user_result(stored),
        "played_at": game.played_at,
        "sort_date": stored.sort_date,
        "time_control": game.time_control,
        "url": game.url,
        "opening": opening_name(game.pgn),
        "analyzed_depth": stored.analyzed_depth,
        "summary": _summary(report),
        "win_curve": report.win_curve if report else [],
    }


def _summary(report: GameReport | None) -> dict[str, Any] | None:
    if report is None:
        return None
    return {
        "acpl": _rounded(report.acpl),
        "accuracy": _rounded(report.accuracy),
        "opponent_accuracy": _rounded(report.opponent_accuracy),
        "counts": {cls: report.counts[cls] for cls in ERROR_CLASSES},
        "user_moves": len(report.user_moves),
    }


def _rounded(value: float | None) -> float | None:
    return None if value is None else round(value, 1)


def game_detail(
    stored: StoredGame, report: GameReport | None, analysis: list[MoveAnalysis]
) -> dict[str, Any]:
    """Full game for the viewer. Unanalysed games still get their moves from the PGN."""
    parsed = chess.pgn.read_game(io.StringIO(stored.game.pgn))
    if parsed is None:
        raise ValueError("PGN ilegible")
    start_fen = parsed.board().fen()
    by_ply = {m.ply: m for m in analysis}
    user_turn = chess.WHITE if stored.game.user_color == "white" else chess.BLACK
    row = game_row(stored, report)
    moves = []
    board = parsed.board()
    for ply, node in enumerate(parsed.mainline(), start=1):
        fen_before = board.fen()
        turn = board.turn
        san = board.san(node.move)
        analysed = by_ply.get(ply)
        if analysed is not None and analysed.uci != node.move.uci():
            analysed = None
        good = analysed is not None and analysed.classification == "ok"
        created = tactics_to_draw(board, node.move, good=good)
        board.push(node.move)
        entry: dict[str, Any] = {
            "ply": ply,
            "move_number": chess.Board(fen_before).fullmove_number,
            "color": "white" if turn == chess.WHITE else "black",
            "by_user": turn == user_turn,
            "san": san,
            "uci": node.move.uci(),
            "fen_before": fen_before,
            "fen_after": board.fen(),
            "clock_seconds": node.clock(),
            "created": created.to_dict() if created else None,
            "analysis": None,
        }
        if analysed is not None:
            entry["label"] = move_label(analysed)
            entry["analysis"] = _move_analysis(
                analysed,
                by_ply.get(ply - 1),
                row["user_elo"] if turn == user_turn else row["opponent_elo"],
            )
        else:
            entry["label"] = f"{entry['move_number']}{'.' if turn == chess.WHITE else '...'}"
        moves.append(entry)

    first = by_ply.get(1)
    return {
        **row,
        "game_ratings": _game_ratings(row, report),
        "start_fen": start_fen,
        "start_eval": _eval(first.eval_before) if first else None,
        "moves": moves,
        "book": _book(parsed, user_turn),
    }


def live_analysis(stored: StoredGame, moves: list[MoveAnalysis], after: int) -> dict[str, Any]:
    """The moves already judged in a game being analysed, from the one that follows `after`."""
    row = game_row(stored, None)
    own = stored.game.user_color == "white"
    fresh = []
    for index, move in enumerate(moves[after:], start=after):
        by_user = (mover(move) == chess.WHITE) == own
        elo = row["user_elo"] if by_user else row["opponent_elo"]
        previous = moves[index - 1] if index else None
        fresh.append({"ply": move.ply, "analysis": _move_analysis(move, previous, elo)})
    return {"start_eval": _eval(moves[0].eval_before) if moves else None, "moves": fresh}


def _game_ratings(row: dict[str, Any], report: GameReport | None) -> dict[str, int | None] | None:
    """What each side's play was worth in this game."""
    if report is None:
        return None
    own, theirs = len(report.user_moves), len(report.opponent_moves)
    score = {"win": 1.0, "draw": 0.5, "loss": 0.0}.get(row["user_result"])
    rival_score = None if score is None else 1 - score
    own_accuracy = accuracy(game_rating_losses(report.user_moves))
    rival_accuracy = accuracy(game_rating_losses(report.opponent_moves))
    return {
        "own": game_rating(own_accuracy, row["user_elo"], own, score),
        "rival": game_rating(rival_accuracy, row["opponent_elo"], theirs, rival_score),
    }


def _book(game: chess.pgn.Game, user_turn: chess.Color) -> dict[str, Any] | None:
    """How far the game follows known openings, and who leaves them."""
    start = game.board()
    found = book_exit(start, game.mainline_moves())
    if found is None:
        return None
    exit_turn = None if found.exit_ply is None else start.turn ^ (found.exit_ply % 2 == 0)
    return {
        "eco": found.opening.eco if found.opening else None,
        "name": found.opening.name if found.opening else None,
        "last_ply": found.last_ply,
        "exit_ply": found.exit_ply,
        "exit_by_user": None if exit_turn is None else exit_turn == user_turn,
        "alternatives": list(found.alternatives),
    }


def _move_analysis(
    m: MoveAnalysis, previous: MoveAnalysis | None, elo: int | None
) -> dict[str, Any]:
    """`elo`: the rating of who moved, so a mistake is judged by their own level."""
    explanation = explain_analysis(m)
    badge = analysis_badge(m, previous)
    return {
        "eval_before": _eval(m.eval_before),
        "eval_after": _eval(m.eval_after),
        "best_move_san": m.best_move_san,
        "best_move_uci": m.eval_before.best_move,
        "engine_line": best_line_san(m, LINE_PLIES),
        "win_loss": round(m.win_loss, 1),
        "accuracy": round(move_accuracy(played_loss(m)), 1),
        "cp_loss": m.cp_loss,
        "classification": m.classification,
        "badge": badge,
        "explanation": explanation.to_dict() if explanation else None,
        "level": None if badge == "tricky" else mistake_level(m, explanation, elo),
        "phase": m.phase,
    }


def _eval(evaluation: PositionEval) -> dict[str, Any]:
    return {
        "text": format_eval(evaluation),
        "cp": evaluation.cp,
        "mate": evaluation.mate,
        "white_win_pct": round(win_percent(evaluation), 1),
        "depth": evaluation.depth,
    }


def user_report(report: UserReport, usernames: list[str]) -> dict[str, Any]:
    return {
        "username": report.username,
        "known_user": report.username.lower() in {u.lower() for u in usernames},
        "games_analyzed": len(report.games),
        "games_pending": report.pending,
        "acpl": None if report.acpl is None else round(report.acpl, 1),
        "counts": {cls: report.counts[cls] for cls in ERROR_CLASSES},
        "by_phase": {
            phase: {cls: report.by_phase[phase][cls] for cls in ERROR_CLASSES} for phase in PHASES
        },
        "results": _results(report),
        "worst_games": [game_row(g.stored, g) for g in report.worst_games(limit=10)],
    }


def _results(report: UserReport) -> dict[UserResult, int]:
    totals: dict[UserResult, int] = {"win": 0, "loss": 0, "draw": 0, "unknown": 0}
    for game in report.games:
        totals[user_result(game.stored)] += 1
    return totals
