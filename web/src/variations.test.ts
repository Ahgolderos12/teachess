import { Chess } from "chess.js";
import { describe, expect, it } from "vitest";

import type { GameMove } from "./types";
import { type Cursor, currentMove, inGame, play, replaceMove, step, type Variation } from "./variations";

const START = new Chess().fen();
const game: GameMove[] = [];
for (const [from, to] of [["e2", "e4"], ["e7", "e5"], ["g1", "f3"]] as const) {
  const fen = game.at(-1)?.fen_after ?? START;
  const made = play([], [], inGame(game.length), { fen, from, to, user: "white", judged: false })!;
  game.push(made.variations[0]!.moves[0]!);
}

const at = (variations: Variation[], cursor: Cursor) =>
  currentMove(game, variations, cursor)?.fen_after ?? START;

/** Plays moves one after another: "d2d4 d7d5". */
function playAll(uci: string, variations: Variation[], cursor: Cursor) {
  for (const move of uci.split(" ")) {
    const fen = at(variations, cursor);
    const next = play(game, variations, cursor, {
      fen,
      from: move.slice(0, 2),
      to: move.slice(2),
      user: "white",
      judged: true,
    })!;
    ({ variations, cursor } = next);
  }
  return { variations, cursor };
}

describe("variations", () => {
  it("follows the game while its own moves are played", () => {
    expect(playAll("e2e4 e7e5", [], inGame(0))).toEqual({ variations: [], cursor: inGame(2) });
  });

  it("leaves the game with another move and goes on from there", () => {
    const { variations, cursor } = playAll("f1c4 g8f6", [], inGame(2));
    expect(cursor).toEqual({ ply: 2, variation: 1, at: 2 });
    expect(variations[0]!.moves.map((m) => `${m.label}${m.san}`)).toEqual(["2.Bc4", "2...Nf6"]);
    expect(variations[0]!.moves.map((m) => m.by_user)).toEqual([true, false]);
    expect(variations[0]!.moves[0]!.pending).toBe("first");
  });

  it("follows a variation already tried and replaces what comes after another move", () => {
    const first = playAll("f1c4 g8f6 d2d3", [], inGame(2));
    const again = playAll("f1c4 g8f6", first.variations, inGame(2));
    expect(again.variations).toBe(first.variations);
    const other = playAll("b1c3", again.variations, again.cursor);
    expect(other.variations[0]!.moves.map((m) => m.san)).toEqual(["Bc4", "Nf6", "Nc3"]);
    const second = playAll("d2d4", other.variations, inGame(2));
    expect(second.variations.map((v) => v.from)).toEqual([2, 2]);
    expect(second.cursor.variation).toBe(2);
  });

  it("walks back into the game and stops at the end", () => {
    const { variations, cursor } = playAll("f1c4", [], inGame(2));
    expect(step(game, variations, cursor, 1)).toEqual(cursor);
    expect(step(game, variations, cursor, -1)).toEqual(inGame(2));
    expect(step(game, variations, inGame(3), 1)).toEqual(inGame(3));
    expect(step(game, variations, inGame(0), -1)).toEqual(inGame(0));
  });

  it("refuses illegal moves and ignores late answers about moves no longer there", () => {
    const illegal = { fen: START, from: "e2", to: "e5", user: "white", judged: true } as const;
    expect(play(game, [], inGame(0), illegal)).toBeNull();
    const { variations } = playAll("f1c4", [], inGame(2));
    expect(replaceMove(variations, game[0]!, game[1]!)).toEqual(variations);
  });
});
