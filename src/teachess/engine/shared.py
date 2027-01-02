"""A whole analysed game inside a link, so that anyone can open it with no server behind.

What Stockfish said goes in the link, packed as tightly as possible: a position's move is its
place among the legal ones. Everything else (labels, explanations, statistics) is worked out
again when the link is opened, with the same code.

The text ends with the version of the format, a digit, so that no chat cuts the link short.
"""

import base64
import binascii
import io
from collections.abc import Sequence
from datetime import UTC, datetime
from typing import Literal

import chess
import chess.pgn

from teachess.engine.analysis import analyse_game
from teachess.engine.models import MoveAnalysis, PositionEval
from teachess.engine.scoring import INACCURACY_WIN
from teachess.engine.stockfish import terminal_score
from teachess.ingest.models import Color, ImportedGame, Platform

VERSION = "1"
MAX_LENGTH = 20_000  # of the text: several times the longest real game
MAX_PLIES = 1000
LONG_LINE = 32  # plies kept where a move fails: its explanation reads the whole line
SHORT_LINE = 5  # and elsewhere: what the screen shows

_RESULTS = ("*", "1-0", "0-1", "1/2-1/2")
_PLATFORMS: tuple[Platform, ...] = ("chesscom", "lichess", "pgn")
# The only pages a link may lead to: it can be forged, and the address ends up in the screen.
_SITES = (
    "https://www.chess.com/game/live/",
    "https://www.chess.com/game/daily/",
    "https://lichess.org/",
)
_OPENINGS = "https://www.chess.com/openings/"
_MAX_TEXT = 200
_SMALL_CP, _BIG_CP, _MAX_MATE = 400, 20_000, 200
_SHORT_TIME, _LONG_TIME = 600, 100_000_000  # tenths of a second


class SharedGameError(ValueError):
    """The link is cut short, altered or from a newer Teachess."""


class _Writer:
    """Numbers below a known limit, one after another, in the least room."""

    def __init__(self) -> None:
        self._total = 0
        self._unit = 1

    def put(self, value: int, limit: int) -> None:
        if not 0 <= value < limit:
            raise SharedGameError(f"{value} no cabe en {limit}")
        self._total += value * self._unit
        self._unit *= limit

    def text(self, value: str) -> None:
        data = value.encode()[:_MAX_TEXT]
        self.put(len(data), _MAX_TEXT + 1)
        for byte in data:
            self.put(byte, 256)

    def data(self) -> bytes:
        return self._total.to_bytes((self._total.bit_length() + 7) // 8, "little")


class _Reader:
    def __init__(self, data: bytes):
        self._rest = int.from_bytes(data, "little")

    def get(self, limit: int) -> int:
        self._rest, value = divmod(self._rest, limit)
        return value

    def at_end(self) -> bool:
        """Whether exactly what was written has been read, neither less nor more."""
        return self._rest == 1

    def text(self) -> str:
        data = bytes(self.get(256) for _ in range(self.get(_MAX_TEXT + 1)))
        text = data.decode(errors="ignore")
        return "".join(c for c in text if c.isprintable())


def pack_game(game: ImportedGame, moves: Sequence[MoveAnalysis], depth: int) -> str:
    """`moves`: the stored analysis of the whole game."""
    parsed = _read(game.pgn)
    headers = parsed.headers
    out = _Writer()
    out.put(_PLATFORMS.index(game.platform), len(_PLATFORMS))
    out.put(game.user_color == "black", 2)
    out.put(_RESULTS.index(game.result) if game.result in _RESULTS else 0, len(_RESULTS))
    out.put(min(depth, 63), 64)
    for name in (game.white, game.black, headers.get("WhiteElo", ""), headers.get("BlackElo", "")):
        out.text(name)
    out.text(game.time_control or "")
    _put_date(out, game.played_at)
    _put_from(out, game.url or "", _SITES)
    opening = headers.get("ECOUrl") or ""
    _put_from(out, opening or headers.get("Opening", ""), (_OPENINGS,))
    out.text(headers.get("Termination", ""))
    board = parsed.board()
    out.text("" if board.fen() == chess.STARTING_FEN else board.fen())

    nodes = list(parsed.mainline())
    if not moves or len(nodes) != len(moves) or len(nodes) > MAX_PLIES:
        raise SharedGameError("La partida no está analizada entera.")
    out.put(len(nodes), MAX_PLIES + 1)
    clocks = all(m.clock_seconds is not None for m in moves)
    out.put(clocks, 2)
    left = {chess.WHITE: 0, chess.BLACK: 0}
    previous_fails = False
    for node, move in zip(nodes, moves, strict=True):
        fails = move.win_loss >= INACCURACY_WIN
        _put_eval(out, board, move.eval_before, long=fails or previous_fails)
        _put_move(out, board, node.move)
        if clocks:
            now = round((move.clock_seconds or 0) * 10)
            _put_time(out, left[board.turn] - now)
            left[board.turn] = now
        board.push(node.move)
        previous_fails = fails
    if not board.is_game_over():
        _put_eval(out, board, moves[-1].eval_after, long=previous_fails)

    out.put(1, 2)  # the end: see `_Reader.at_end`
    data = out.data()
    checked = binascii.crc_hqx(data, 0).to_bytes(2, "little") + data
    return base64.urlsafe_b64encode(checked).decode().rstrip("=") + VERSION


def unpack_game(text: str) -> tuple[ImportedGame, list[MoveAnalysis], int]:
    """The game, its analysis and the depth it was made at."""
    text = text.strip()
    if not text or len(text) > MAX_LENGTH:
        raise SharedGameError("El enlace no lleva una partida.")
    if text[-1] != VERSION:
        raise SharedGameError("El enlace está incompleto o es de una versión más nueva.")
    try:
        body = text[:-1]
        checked = base64.b64decode(body + "=" * (-len(body) % 4), altchars=b"-_", validate=True)
        check, data = checked[:2], checked[2:]
        if binascii.crc_hqx(data, 0).to_bytes(2, "little") != check:
            raise ValueError("checksum")
        return _unpack(_Reader(data))
    except (ValueError, ArithmeticError, LookupError, OSError):  # also SharedGameError
        raise SharedGameError(
            "El enlace está incompleto. Pide que te lo manden otra vez."
        ) from None


def _unpack(source: _Reader) -> tuple[ImportedGame, list[MoveAnalysis], int]:
    platform = _PLATFORMS[source.get(len(_PLATFORMS))]
    color: Color = "black" if source.get(2) else "white"
    result = _RESULTS[source.get(len(_RESULTS))]
    depth = source.get(64)
    white, black, white_elo, black_elo = (source.text() for _ in range(4))
    time_control = source.text()
    played_at = _get_date(source)
    url = _get_from(source, _SITES)
    opening = _get_from(source, (_OPENINGS,))
    termination = source.text()
    fen = source.text()

    parsed = chess.pgn.Game()
    if fen:
        parsed.setup(chess.Board(fen))
    headers = {
        "White": white,
        "Black": black,
        "Result": result,
        "WhiteElo": white_elo,
        "BlackElo": black_elo,
        "TimeControl": time_control,
        "Termination": termination,
        "ECOUrl" if opening.startswith(_OPENINGS) else "Opening": opening,
    }
    for key, value in headers.items():
        if value:
            parsed.headers[key] = value
    if played_at:
        parsed.headers["Date"] = played_at[:10].replace("-", ".")

    board = parsed.board()
    if not board.is_valid():
        raise SharedGameError("posición")
    plies = source.get(MAX_PLIES + 1)
    clocks = bool(source.get(2))
    left = {chess.WHITE: 0, chess.BLACK: 0}
    evals: list[PositionEval] = []
    node: chess.pgn.GameNode = parsed
    for _ in range(plies):
        evals.append(_get_eval(source, board, depth))
        move = _get_move(source, board)
        node = node.add_variation(move)
        if clocks:
            left[board.turn] -= _get_time(source)
            node.set_clock(left[board.turn] / 10)
        board.push(move)
    if board.is_game_over():
        evals.append(PositionEval(*terminal_score(board), best_move=None, pv=(), depth=0))
    else:
        evals.append(_get_eval(source, board, depth))
    if not source.at_end():  # written in another format: what was read is not the game
        raise SharedGameError("formato")

    names = (white, black) if color == "white" else (black, white)
    game = ImportedGame(
        platform=platform,
        external_id="shared",
        username=names[0] or "?",
        user_color=color,
        white=white,
        black=black,
        result=result,
        time_control=time_control or None,
        played_at=played_at,
        url=url if url.startswith(_SITES) else None,
        pgn=str(parsed),
    )
    return game, analyse_game(parsed, _Replay(evals), depth), depth


class _Replay:
    """The Engine of `analyse_game`: what Stockfish said when the game was analysed."""

    def __init__(self, evals: Sequence[PositionEval]):
        self._evals = iter(evals)

    def analyse(self, board: chess.Board, depth: int) -> PositionEval:
        return next(self._evals)


def _read(pgn: str) -> chess.pgn.Game:
    parsed = chess.pgn.read_game(io.StringIO(pgn))
    if parsed is None:
        raise SharedGameError("El PGN de la partida no se puede leer.")
    return parsed


# --- moves and evaluations -----------------------------------------------------------------


def _legal(board: chess.Board) -> list[str]:
    return sorted(move.uci() for move in board.legal_moves)


def _put_move(out: _Writer, board: chess.Board, move: chess.Move) -> None:
    legal = _legal(board)
    out.put(legal.index(move.uci()), len(legal))


def _get_move(source: _Reader, board: chess.Board) -> chess.Move:
    legal = _legal(board)
    return chess.Move.from_uci(legal[source.get(len(legal))])


def _put_eval(out: _Writer, board: chess.Board, found: PositionEval, *, long: bool) -> None:
    _put_score(out, found.cp, found.mate)
    _put_score(out, found.second_cp, found.second_mate)
    out.put(long, 2)
    limit = LONG_LINE if long else SHORT_LINE
    line: list[chess.Move] = []
    end = board.copy(stack=False)
    for uci in found.pv[:limit]:
        move = chess.Move.from_uci(uci)
        if not end.is_legal(move):
            break
        line.append(move)
        end.push(move)
    out.put(len(line), limit + 1)
    end = board.copy(stack=False)
    for move in line:
        _put_move(out, end, move)
        end.push(move)


def _get_eval(source: _Reader, board: chess.Board, depth: int) -> PositionEval:
    cp, mate = _get_score(source)
    second_cp, second_mate = _get_score(source)
    limit = LONG_LINE if source.get(2) else SHORT_LINE
    end = board.copy(stack=False)
    line: list[str] = []
    for _ in range(source.get(limit + 1)):
        move = _get_move(source, end)
        line.append(move.uci())
        end.push(move)
    best = line[0] if line else None
    return PositionEval(cp, mate, best, tuple(line), depth, second_cp, second_mate)


_Kind = Literal[0, 1, 2, 3]  # none, a small advantage, a big one, a mate


def _put_score(out: _Writer, cp: int | None, mate: int | None) -> None:
    kind: _Kind
    if mate is not None:
        kind, value, top = 3, max(-_MAX_MATE, min(_MAX_MATE, mate)), _MAX_MATE
    elif cp is None:
        return out.put(0, 4)
    elif abs(cp) <= _SMALL_CP:
        kind, value, top = 1, cp, _SMALL_CP
    else:
        kind, value, top = 2, max(-_BIG_CP, min(_BIG_CP, cp)), _BIG_CP
    out.put(kind, 4)
    return out.put(value + top, 2 * top + 1)


def _get_score(source: _Reader) -> tuple[int | None, int | None]:
    kind = source.get(4)
    if kind == 0:
        return None, None
    top = (_SMALL_CP, _BIG_CP, _MAX_MATE)[kind - 1]
    value = source.get(2 * top + 1) - top
    return (None, value) if kind == 3 else (value, None)


# --- the rest ------------------------------------------------------------------------------


def _put_time(out: _Writer, spent: int) -> None:
    """Tenths of a second gone from a clock; with an increment it can also gain them."""
    short = -_SHORT_TIME <= spent < _SHORT_TIME
    top = _SHORT_TIME if short else _LONG_TIME
    out.put(short, 2)
    out.put(spent + top, 2 * top)


def _get_time(source: _Reader) -> int:
    top = _SHORT_TIME if source.get(2) else _LONG_TIME
    return source.get(2 * top) - top


def _put_date(out: _Writer, played_at: str | None) -> None:
    """None, only the day, or the second it was played."""
    try:
        moment = datetime.fromisoformat(played_at or "")
    except ValueError:
        return out.put(0, 3)
    out.put(1 if len(played_at or "") == 10 else 2, 3)
    if moment.tzinfo is None:
        moment = moment.replace(tzinfo=UTC)
    return out.put(max(0, int(moment.timestamp())), 2**33)


def _get_date(source: _Reader) -> str | None:
    kind = source.get(3)
    if kind == 0:
        return None
    moment = datetime.fromtimestamp(source.get(2**33), UTC)
    return moment.date().isoformat() if kind == 1 else moment.isoformat()


def _put_from(out: _Writer, value: str, starts: Sequence[str]) -> None:
    """A text that usually starts in one of a few ways."""
    index = next((i for i, start in enumerate(starts) if value.startswith(start)), len(starts))
    out.put(index, len(starts) + 1)
    out.text(value.removeprefix(starts[index]) if index < len(starts) else value)


def _get_from(source: _Reader, starts: Sequence[str]) -> str:
    index = source.get(len(starts) + 1)
    return (starts[index] if index < len(starts) else "") + source.text()
