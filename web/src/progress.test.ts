import { describe, expect, it } from "vitest";

import { findingExamples, findingText, recentChange } from "./progress";
import type { Evidence, Finding, PlayerStats } from "./types";

const START = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
const evidence = (game_id: number, more: Partial<Evidence> = {}): Evidence => ({
  game_id,
  opponent: "Bob",
  user_color: "white",
  move: "1.Nf3",
  fen_before: START,
  classification: "blunder",
  win_loss_pct: 30.4,
  win_after_pct: 20,
  ...more,
});
const finding = (...list: Evidence[]) => ({ summary: "", evidence: list }) as unknown as Finding;

describe("findingExamples", () => {
  it("gives the board after the move and how much it cost", () => {
    const [example] = findingExamples([finding(evidence(7))]);
    expect(example).toMatchObject({ gameId: 7, ply: 1, uci: "g1f3", badge: "blunder", before: 50, after: 20 });
    expect(example!.fen).toMatch(/^rnbqkbnr\/pppppppp\/8\/8\/8\/5N2/);
  });

  it("counts Black's moves as even plies", () => {
    const black = START.replace(" w ", " b ");
    const [example] = findingExamples([finding(evidence(7, { move: "12...Nf6", fen_before: black }))]);
    expect(example!.ply).toBe(24);
  });

  it("prefers a game not shown yet, and does without an example if there is none", () => {
    const found = findingExamples([
      finding(evidence(1)),
      finding(evidence(1), evidence(2)),
      finding(evidence(1)),
      finding(evidence(3, { move: undefined })),
    ]);
    expect(found.map((e) => e?.gameId ?? null)).toEqual([1, 2, 1, null]);
  });
});

it("names openings in Spanish", () => {
  const list = "2 aperturas con pocos puntos: Scandinavian Defense con blancas (0 %), London System con negras (33 %).";
  expect(findingText(list)).toBe(
    "2 aperturas con pocos puntos: Escandinava con blancas (0\u00a0%), Sistema Londres con negras (33\u00a0%).",
  );
  const plain = "En el medio juego cometes 4,2 errores (con blancas 3).";
  expect(findingText(plain)).toBe(plain);
});

describe("recentChange", () => {
  const games = (count: number) =>
    Array.from({ length: count }, (_, i) => ({ accuracy: i, blunders: i < count / 2 ? 2 : 1 })) as unknown as PlayerStats["timeline"];

  it("compares the latest games with the ones before", () => {
    expect(recentChange({ timeline: games(20), recent_games: 20 })).toEqual({
      games: 10,
      accuracy: { now: 14.5, before: 4.5 },
      errors: { now: 1, before: 2 },
    });
    expect(recentChange({ timeline: games(100), recent_games: 20 })!.games).toBe(20);
    expect(recentChange({ timeline: games(100), recent_games: 35 })!.games).toBe(35);
  });

  it("says nothing with few games", () => {
    expect(recentChange({ timeline: games(19), recent_games: 19 })).toBeNull();
  });
});
