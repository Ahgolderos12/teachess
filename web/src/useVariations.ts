import { useCallback, useEffect, useRef, useState } from "react";

import { api } from "./api";
import type { Color, GameMove } from "./types";
import { type Cursor, currentMove, inGame, judge, play, replaceMove, type Variation } from "./variations";

const DEEP_DELAY_MS = 300; // passing through a move does not start a deep search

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
  const asked = useRef(new Set<string>());

  const move = currentMove(moves, variations, cursor);
  const pending = move?.pending;

  // A quick verdict first, then the full one if the player stays on the move.
  useEffect(() => {
    if (!move || !pending) return;
    const quick = pending === "first";
    const key = `${pending} ${move.uci} ${move.fen_before}`;
    const ask = () => {
      if (asked.current.has(key)) return;
      asked.current.add(key);
      api
        .evaluateMove(move.fen_before, move.uci, gameId, quick)
        .then((result) => setVariations((all) => replaceMove(all, move, judge(move, result, quick))))
        .catch((err: unknown) => {
          setError(err instanceof Error ? err.message : String(err));
          setVariations((all) => replaceMove(all, move, { ...move, pending: undefined }));
        })
        .finally(() => asked.current.delete(key));
    };
    const timer = window.setTimeout(ask, quick ? 0 : DEEP_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [move, pending, gameId]);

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
