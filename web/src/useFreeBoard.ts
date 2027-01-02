import { useEffect, useState } from "react";

import { api } from "./api";
import { allMoves, cutFrom, emptyLine, ending, type FreeLine, playFree, readFen, replaceInLine, restore, save, START_FEN, type Step } from "./freeBoard";
import type { Color, Evaluation, GameMove } from "./types";
import { useJudge } from "./useVariations";
import { type Cursor, currentMove, inGame } from "./variations";

const KEY = "teachess.board";

interface State {
  line: FreeLine;
  cursor: Cursor;
  orientation: Color;
}

let kept: State | null = null; // while the app is open, with what Stockfish said

/** What Stockfish says of the position the line starts from. */
export interface StartVerdict {
  evaluation: Evaluation | null;
  reply: string; // the line it would follow
  waiting: boolean;
}

function firstState(asked: string | null, side: Color | null): State {
  const fen = asked && readFen(asked);
  if (fen) return { line: emptyLine(fen), cursor: inGame(0), orientation: side ?? "white" };
  if (kept) return kept;
  let saved: State | null = null;
  try {
    saved = restore(localStorage.getItem(KEY), true);
  } catch {
    // Private windows may refuse storage.
  }
  return saved ?? { line: emptyLine(START_FEN), cursor: inGame(0), orientation: "white" };
}

/** The analysis board: what is played on it, judged as it is played, and kept when leaving. */
export function useFreeBoard(asked: string | null, side: Color | null, engine: boolean) {
  const [state, setState] = useState(() => firstState(asked, side));
  const [error, setError] = useState<string | null>(null);
  const { line, cursor } = state;
  const move = currentMove(line.moves, line.variations, cursor);

  useEffect(() => {
    kept = state;
    try {
      localStorage.setItem(KEY, save(state.line, state.cursor, state.orientation));
    } catch {
      // It lasts until the page is closed.
    }
  }, [state]);

  const onJudged = (old: GameMove, judged: GameMove, failure: string | null) => {
    if (failure) setError(failure);
    setState((s) => ({ ...s, line: replaceInLine(s.line, old, judged) }));
  };
  useJudge(engine ? move : undefined, undefined, onJudged);
  // The rest of a pasted game, one by one and only the quick verdict, while the board is used.
  const waiting = move?.pending === "first" ? undefined : allMoves(line).find((m) => m.pending === "first");
  useJudge(engine ? waiting : undefined, undefined, onJudged);

  const start = useStart(line.start, engine, setError);

  const goTo = (next: Cursor) => {
    setError(null);
    setState((s) => ({ ...s, cursor: next }));
  };
  /** Plays one move or several from a position of the line; false if the first is illegal. */
  const playFrom = (from: Cursor, steps: Step[]): boolean => {
    let next = { line, cursor: from };
    let played = false;
    for (const step of steps) {
      const after = playFree(next.line, next.cursor, step, true);
      if (!after) break;
      next = after;
      played = true;
    }
    if (!played) return false;
    setError(null);
    setState((s) => ({ ...s, ...next }));
    return true;
  };
  const load = (next: FreeLine, orientation: Color = state.orientation) => {
    setError(null);
    setState({ line: next, cursor: inGame(0), orientation });
  };

  return {
    ...state,
    move,
    error,
    start,
    goTo,
    playFrom,
    load,
    cut: () => setState((s) => ({ ...s, ...cutFrom(s.line, s.cursor) })),
    remove: (id: number) =>
      setState((s) => ({
        ...s,
        line: { ...s.line, variations: s.line.variations.filter((v) => v.id !== id) },
        cursor: s.cursor.variation === id ? inGame(s.cursor.ply) : s.cursor,
      })),
    flip: () => setState((s) => ({ ...s, orientation: s.orientation === "white" ? "black" : "white" })),
  };
}

function useStart(fen: string, engine: boolean, onError: (message: string) => void): StartVerdict {
  const [known, setKnown] = useState<{ fen: string; verdict: StartVerdict } | null>(null);
  useEffect(() => {
    if (!engine || ending(fen)) return;
    let current = true;
    const ask = async (quick: boolean) => {
      const answer = await api.evaluate(fen, undefined, quick);
      if (!current) return;
      const evaluation =
        answer.eval === undefined || answer.white_win_pct === undefined
          ? null
          : { text: answer.eval, cp: null, mate: null, white_win_pct: answer.white_win_pct, depth: answer.depth ?? 0 };
      setKnown({ fen, verdict: { evaluation, reply: answer.engine_line ?? "", waiting: quick } });
    };
    ask(true)
      .then(() => (current ? ask(false) : undefined))
      .catch((err: unknown) => {
        if (!current) return;
        onError(err instanceof Error ? err.message : String(err));
        setKnown((was) => (was?.fen === fen ? { fen, verdict: { ...was.verdict, waiting: false } } : { fen, verdict: NOTHING }));
      });
    return () => {
      current = false;
    };
  }, [fen, engine, onError]);
  return known?.fen === fen ? known.verdict : { ...NOTHING, waiting: engine && !ending(fen) };
}

const NOTHING: StartVerdict = { evaluation: null, reply: "", waiting: false };
