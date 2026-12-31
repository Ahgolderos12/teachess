import { describe, expect, it } from "vitest";

import { groupOpenings, openingToWorkOn, searchOpenings } from "./openings";
import type { Color, PlayerOpening } from "./types";

function opening(name: string, color: Color, first: string | null, wins: number, losses: number): PlayerOpening {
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
    recent: [],
  };
}
const caro = opening("Caro-Kann Defense", "black", "e4", 2, 5);
const french = opening("French Defense", "black", "e4", 3, 1);
const slav = opening("Slav Defense", "black", "d4", 1, 1);
const london = opening("London System", "white", "d4", 2, 2);
const odd = opening("Odd", "white", null, 0, 1);

describe("groupOpenings", () => {
  it("puts White first and then the first moves met most often", () => {
    const groups = groupOpenings([slav, caro, french, odd, london], "start");
    expect(groups.map((g) => [g.title, g.record.games])).toEqual([
      ["Con blancas, 1.d4", 4],
      ["Con blancas, otros comienzos", 1],
      ["Con negras, contra 1.e4", 11],
      ["Con negras, contra 1.d4", 2],
    ]);
    expect(groups[2]!.openings).toEqual([caro, french]);
  });

  it("judges only the openings with enough games", () => {
    const groups = groupOpenings([slav, caro, french, london], "result");
    expect(groups.map((g) => [g.title, g.openings])).toEqual([
      ["Te cuestan", [caro]],
      ["Equilibradas", [london]],
      ["Te van bien", [french]],
      ["Pocas partidas para saberlo", [slav]],
    ]);
  });

  it("has nothing to show without openings", () => {
    expect(groupOpenings([], "none")).toEqual([]);
    expect(groupOpenings([caro, odd], "none")[0]!.openings).toEqual([caro, odd]);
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
