import { describe, expect, it } from "vitest";

import { bestOpening, openingToWorkOn, periodStart, repertoire, searchOpenings, sortOpenings } from "./openings";
import type { Color, PlayerOpening } from "./types";

function opening(name: string, color: Color, first: string | null, wins: number, losses: number, played: string | null = null): PlayerOpening {
  return {
    opening: name,
    color,
    games: wins + losses,
    wins,
    draws: 0,
    losses,
    points: wins,
    score_pct: null,
    accuracy: null,
    decided_early: 0,
    line: first ? [{ san: first, uci: "", fen: "" }] : [],
    recent: played ? [{ game_id: 1, opponent: "", outcome: "win", played_at: played }] : [],
  };
}
const caro = opening("Caro-Kann Defense", "black", "e4", 2, 5);
const french = opening("French Defense", "black", "e4", 3, 1);
const slav = opening("Slav Defense", "black", "d4", 1, 1);
const london = opening("London System", "white", "d4", 2, 2);
const odd = opening("Odd", "white", null, 0, 1);

describe("repertoire", () => {
  it("puts one colour's openings under their first move and the odd ones together", () => {
    const many = opening("Kings Pawn Opening", "black", "e4", 20, 10);
    const grob = opening("Grob Opening", "black", "g4", 1, 0);
    const groups = repertoire([slav, caro, french, odd, london, many, grob], "black", "games");
    expect(groups.map((g) => [g.title, g.record.games])).toEqual([
      ["Contra 1.e4", 41],
      ["Contra otros comienzos", 3],
    ]);
    expect(groups[0]!.openings).toEqual([many, caro, french]);
    expect(repertoire([london, odd], "white", "games").map((g) => g.title)).toEqual(["Con 1.d4", "Con otros comienzos"]);
    expect(repertoire([london], "black", "games")).toEqual([]);
  });

  it("sorts by result leaving those with too few games last", () => {
    expect(sortOpenings([slav, caro, french], "best")).toEqual([french, caro, slav]);
    expect(sortOpenings([slav, french, caro], "worst")).toEqual([caro, french, slav]);
  });
});

it("finds openings by their Spanish or English name, without accents", () => {
  expect(searchOpenings([caro, french], "frances")).toEqual([french]);
  expect(searchOpenings([caro, french], "caro kann")).toEqual([caro]);
  expect(searchOpenings([caro, french], "")).toEqual([caro, french]);
});

it("works on the opening that loses the most, never on one with too few games", () => {
  expect(openingToWorkOn([odd, french, caro])).toBe(caro);
  expect(openingToWorkOn([odd, french, london])).toBeNull();
});

it("leaves out what the player no longer plays", () => {
  const old = opening("Modern Defense", "white", "d4", 2, 20, "2025-04-01");
  const now = opening("Philidor Defense", "white", "e4", 7, 12, "2026-12-20");
  const good = opening("Pirc Defense", "black", "e4", 9, 3, "2026-11-20");
  const better = opening("Scotch Game", "white", "e4", 20, 2, "2023-11-20");
  expect(openingToWorkOn([old, now, good, better])).toBe(now);
  expect(bestOpening([old, now, good, better])).toBe(good);
});

it("starts a period the same day of an earlier month, or its last one", () => {
  expect(periodStart(3, new Date(2027, 0, 1))).toBe("2026-10-01");
  expect(periodStart(3, new Date(2026, 4, 31))).toBe("2026-02-28");
});
