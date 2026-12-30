from dataclasses import replace

import chess
import pytest

from teachess.coach.questions import (
    _stops_reply,
    answer_move,
    answer_often,
    general_answers,
    move_questions,
)
from teachess.engine.analysis import analyse_game
from teachess.engine.models import MoveAnalysis
from teachess.memory.models import Thought
from teachess.memory.profile import player_memory, suppositions
from teachess.patterns.facts import GameFacts
from tests.fakes import SCHOLAR_PGN, ScriptedEngine, ev, read
from tests.test_today import scholar_facts


def nf6(facts: GameFacts) -> MoveAnalysis:
    [found] = [um.move for um in facts.user_moves if um.move.ply == 6]
    return found


def thought(game_id: int, text: str) -> Thought:
    move = nf6(scholar_facts(game_id))
    return Thought(game_id, 6, text, "2026-12-30", move.san, move.fen_before, "Bob", None)


def test_nothing_is_supposed_without_enough_evidence() -> None:
    assert suppositions([scholar_facts(1), scholar_facts(2)], [thought(1, "Iba con prisa")]) == []
    assert suppositions([], []) == []


def test_repeated_mistakes_and_words_become_suppositions() -> None:
    games = [scholar_facts(i) for i in range(1, 5)]
    said = [thought(1, "Iba con prisa"), thought(2, "Tenía prisa"), thought(3, "Atacar")]
    reply, hurry = suppositions(games, said)
    assert reply.kind == "misses_reply" and reply.evidence.startswith("En 4 de tus 4")
    assert reply.examples[0] == {"game_id": 1, "ply": 6, "move": "3...Nf6", "opponent": "Bob"}
    assert hurry.kind == "hurries" and "2 de las 3" in hurry.evidence


def test_memory_keeps_the_levels_apart_and_the_players_verdict() -> None:
    games = [scholar_facts(i) for i in range(1, 5)]
    memory = player_memory(games, [thought(1, "Atacar f7")], {"misses_reply": False})
    assert memory["games"] == 4
    assert [(s["move"], s["text"]) for s in memory["said"]] == [("3...Nf6", "Atacar f7")]
    assert memory["measured"][0]["text"]
    assert [(s["kind"], s["agrees"]) for s in memory["supposed"]] == [("misses_reply", False)]


def test_questions_depend_on_the_move() -> None:
    moves = analyse_game(read(SCHOLAR_PGN), ScriptedEngine(), 10)
    own_error = moves[5]
    assert [q["id"] for q in move_questions(own_error, True)] == ["why", "best", "often"]
    assert move_questions(own_error, True)[1]["text"] == "¿Para qué servía g6?"
    assert [q["id"] for q in move_questions(own_error, False)] == ["why", "punish"]
    assert [q["id"] for q in move_questions(moves[0], True)] == ["quality", "next"]
    assert [q["id"] for q in move_questions(moves[6], False)] == ["quality"]  # mate: no reply


def test_answers_come_from_the_stored_analysis() -> None:
    facts = scholar_facts()
    move = nf6(facts)
    why = answer_move("why", move, facts)
    assert why and why["text"] == "Permite mate en una jugada."
    best = answer_move("best", move, facts)
    assert best is not None
    assert "bajó al 0 %" in best["text"]
    # The page shows whose each move is: these are the player's, any other one the rival's.
    assert best["own_moves"] == sorted({move.san, str(move.best_move_san)})
    # Qxf7 stays legal after 3...g6, and the king can take: nothing is claimed about g6xh5.
    assert "puedes capturar" not in best["text"]
    assert answer_move("next", move, facts) is None
    rival = scholar_facts(color="white")
    punish = answer_move("punish", move, rival)
    assert punish and punish["text"] == "Lo mejor era seguir con 4. Qxf7#."


@pytest.mark.parametrize(
    ("fen", "played", "best", "reply", "expected"),
    [
        # b4 is covered by the pawn on a3.
        ("4k3/8/8/8/q7/8/P7/1N2K3 w - - 0 1", "e1e2", "a2a3", "a4b4", "capturar con axb4"),
        # Nothing stops the queen: nothing is claimed.
        ("4k3/8/8/8/q7/8/P7/1N2K3 w - - 0 1", "e1e2", "e1d2", "a4b4", None),
        # The reply is not possible once the piece that made it is gone.
        ("4k3/8/8/8/q7/1P6/8/4K3 w - - 0 1", "e1e2", "b3a4", "a4b4", "no puede jugar Qb4"),
    ],
)
def test_what_the_best_move_does_against_the_reply(
    fen: str, played: str, best: str, reply: str, expected: str | None
) -> None:
    board = chess.Board(fen)
    base = nf6(scholar_facts())
    move = replace(
        base,
        fen_before=fen,
        uci=played,
        best_move_san=board.san(chess.Move.from_uci(best)),
        eval_before=ev(0, best),
        eval_after=ev(0, reply),
    )
    stops = _stops_reply(board, move)
    assert (stops is None) if expected is None else (stops is not None and expected in stops[0])
    if stops is not None:
        assert stops[1] == ("axb4" if "capturar" in stops[0] else "")


def test_how_often_counts_the_same_kind_of_mistake() -> None:
    games = [scholar_facts(i) for i in range(1, 5)]
    alone = answer_often(1, nf6(games[0]), games[:1])
    assert alone["text"].startswith("No.") and alone["examples"] == []
    # The very same position in other games counts too.
    often = answer_often(1, nf6(games[0]), games)
    assert often["text"].startswith("Sí.") and "4 partidas" in often["text"]
    assert [e["game_id"] for e in often["examples"]] == [2, 3, 4]
    general = general_answers(games)
    assert [q["id"] for q in general][-2:] == ["repeated", "phases"]
    assert "permitir un mate: 4 veces en 4 partidas" in general[-2]["answer"]["text"]
    assert general_answers([scholar_facts(analysed=False)]) == []
