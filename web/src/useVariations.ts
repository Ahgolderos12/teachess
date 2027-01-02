import { useCallback, useEffect, useRef, useState } from "react";

import { api } from "./api";
import type { Color, GameMove } from "./types";
import { type Cursor, currentMove, inGame, judge, play, replaceMove, type Variation } from "./variations";

const DEEP_DELAY_MS = 300; // passing through a move does not start a deep search

/**
 * Asks Stockfish about a move that waits for it: a quick verdict first, then the full one if the
 * player stays on the move. `onJudged` gets the move as it was and as it is now.
 */
export function useJudge(
  move: GameMove | undefined,
  gameId: number | undefined,
  onJudged: (old: GameMove, judged: GameMove, error: string | null) => void,
) {
  const asked = useRef(new Set<string>());
  const report = useRef(onJudged);
  report.current = onJudged;
  const pending = move?.pending;
  useEffect(() => {
    if (!move || !pending) return;
    const quick = pending === "first";
    const key = `${pending} ${move.uci} ${move.fen_before}`;
    const ask = () => {
      if (asked.current.has(key)) return;
      asked.current.add(key);
      api
        .evaluateMove(move.fen_before, move.uci, gameId, quick)
        .then((result) => report.current(move, judge(move, result, quick), null))
        .catch((err: unknown) =>
          report.current(move, { ...move, pending: undefined }, err instanceof Error ? err.message : String(err)),
        )
        .finally(() => asked.current.delete(key));
    };
    const timer = window.setTimeout(ask, quick ? 0 : DEEP_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [move, pending, gameId]);
}

/** Position on the board of a game and the variations tried on it, judged as they are played. */
export function useVariations({
  moves,
  start,
  user,
  gameId,
  engine,
}: {
  moves: GameMove[];
  start: number; // ply to open on
  user: Color;
  gameId: number | undefined; // to use the depth of its analysis
  engine: boolean; // Stockfish is available
}) {
  const [variations, setVariations] = useState<Variation[]>([]);
  const [cursor, setCursor] = useState<Cursor>(() => inGame(start));
  const [error, setError] = useState<string | null>(null);
  const move = currentMove(moves, variations, cursor);
  useJudge(move, gameId, (old, judged, failure) => {
    if (failure) setError(failure);
    setVariations((all) => replaceMove(all, old, judged));
  });

  const goTo = useCallback((next: Cursor) => {
    setError(null);
    setCursor(next);
  }, []);

  /** Plays a move from a position of the line; false if it is illegal. */
  const tryMove = (parent: Cursor, fen: string, from: string, to: string): boolean => {
    const next = play(moves, variations, parent, { fen, from, to, user, judged: engine });
    if (!next) return false;
    setVariations(next.variations);
    goTo(next.cursor);
    return true;
  };

  const remove = (id: number) => {
    setVariations((all) => all.filter((v) => v.id !== id));
    if (cursor.variation === id) goTo(inGame(cursor.ply));
  };

  return { variations, cursor, move, error, goTo, tryMove, remove };
}
