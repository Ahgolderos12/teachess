import { describe, expect, it } from "vitest";

import { advice, branches, follow, moveWords, numbered, toneOf } from "./openingTree";
import type { OpeningTree, TreeMove, TreePosition } from "./types";

const move = (san: string, wins: number, losses: number, to = 0): TreeMove => ({ san, uci: "e2e4", to, games: wins + losses, wins, draws: 0, losses });
const position = (moves: TreeMove[], opening: string | null = null): TreePosition => {
  const games = moves.reduce((sum, m) => sum + m.games, 0);
  return { fen: "", opening, games, wins: 0, draws: 0, losses: 0, moves, once: 0, recent: [] };
};

it("says moves in words", () => {
  expect(["Nf3", "e4", "Bxc6+", "exd5", "O-O", "O-O-O+", "Rad1", "e8=Q#", "Nbxd7"].map(moveWords)).toEqual([
    "Caballo a f3",
    "Peón a e4",
    "Alfil come en c6 y jaque",
    "Peón come en d5",
    "Enroque corto",
    "Enroque largo y jaque",
    "Torre a d1",
    "Peón a e8 y corona dama y mate",
    "Caballo come en d7",
  ]);
  expect([numbered(0, "e4"), numbered(5, "Nf6")]).toEqual(["1. e4", "3...Nf6"]);
});

it("follows a line while the player has met it, keeping the last opening with a name", () => {
  const tree: OpeningTree = {
    time_classes: [],
    games: {},
    positions: [position([move("e4", 3, 1, 1)]), position([move("e6", 2, 1, 2)], "Kings Pawn Opening"), position([])],
  };
  const steps = follow(tree, ["e4", "e6", "d4"]);
  expect(steps.map((s) => [s.move.san, s.opening])).toEqual([
    ["e4", "Kings Pawn Opening"],
    ["e6", "Kings Pawn Opening"],
  ]);
});

describe("advice", () => {
  const usual = move("Bc4", 10, 10);
  it("points at a move of the player's that clearly goes better, with enough games", () => {
    const better = move("Bb5", 8, 2);
    expect(advice(position([usual, better, move("d4", 2, 0)]), true)).toEqual({ usual, better });
    expect(advice(position([usual, move("d4", 2, 0)]), true)).toEqual({ usual, better: null });
  });
  it("points at the rival's move that costs the most", () => {
    const hard = move("d5", 2, 9);
    expect(advice(position([usual, hard, move("c5", 0, 3)]), false)).toEqual({ hard });
    expect(advice(position([usual]), false)).toBeNull();
  });
});

it("leaves rare branches out of the map and counts their games", () => {
  const { shown, rest } = branches(position([move("e5", 50, 40), move("c5", 5, 3), move("a6", 1, 1)]), 6);
  expect([shown.map((m) => m.san), rest]).toEqual([["e5", "c5"], 2]);
  expect([move("a", 6, 4), move("b", 5, 5), move("c", 1, 4), move("d", 2, 0)].map(toneOf)).toEqual(["good", "even", "bad", "few"]);
});
