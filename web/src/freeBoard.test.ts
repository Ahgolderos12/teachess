import { Chess } from "chess.js";
import { describe, expect, it } from "vitest";

import { cutFrom, emptyLine, ending, engineMoves, fenAt, type FreeLine, playFree, promotes, readFen, readLine, replaceInLine, restore, save, START_FEN, stepOf, toPgn, wholeLine } from "./freeBoard";
import { type Cursor, inGame } from "./variations";

function playAll(uci: string, line: FreeLine = emptyLine(START_FEN), cursor: Cursor = inGame(0)) {
  for (const move of uci.split(" ")) ({ line, cursor } = playFree(line, cursor, stepOf(move), true)!);
  return { line, cursor };
}
const sans = (moves: { san: string }[]) => moves.map((m) => m.san).join(" ");

describe("analysis board", () => {
  it("grows the main line and keeps every other try as a variation", () => {
    const main = playAll("e2e4 e7e5 g1f3").line;
    const first = playAll("c7c5 g1f3 d7d6", main, inGame(1));
    expect(first.cursor).toEqual({ ply: 1, variation: 1, at: 3 });
    // Leaving a variation halfway keeps it whole.
    const second = playAll("b8c6", first.line, { ply: 1, variation: 1, at: 2 });
    expect(sans(second.line.moves)).toBe("e4 e5 Nf3");
    expect(second.line.variations.map((v) => sans(v.moves))).toEqual(["c5 Nf3 d6", "c5 Nf3 Nc6"]);
    expect(sans(wholeLine(second.line, second.cursor))).toBe("e4 c5 Nf3 Nc6");
    // And playing what is already there only goes to it.
    const again = playFree(second.line, { ply: 1, variation: 1, at: 2 }, stepOf("b8c6"), true)!;
    expect(again).toEqual(second);
    expect(playFree(main, inGame(0), stepOf("e2e5"), true)).toBeNull();
  });

  it("takes moves back, and a variation tried instead takes their place", () => {
    const { line } = playAll("c7c5 g1f3", playAll("e2e4 e7e5 g1f3").line, inGame(1));
    const cut = cutFrom(line, inGame(2));
    expect(sans(cut.line.moves)).toBe("e4 c5 Nf3");
    expect(cut.line.moves.map((m) => m.ply)).toEqual([1, 2, 3]);
    expect(cut.line.variations).toEqual([]);
    expect(cut.cursor).toEqual(inGame(1));
    const shorter = cutFrom(line, { ply: 1, variation: 1, at: 1 });
    expect(shorter.line.variations).toEqual([]);
    expect(shorter.cursor).toEqual(inGame(1));
  });

  it("gives the verdict to a move wherever it is", () => {
    const { line } = playAll("b8c6", playAll("c7c5 g1f3 d7d6", playAll("e2e4 e7e5").line, inGame(1)).line, { ply: 1, variation: 1, at: 2 });
    const move = line.variations[0]!.moves[1]!;
    const judged = replaceInLine(line, move, { ...move, pending: undefined });
    expect(judged.variations.map((v) => v.moves[1]!.pending)).toEqual([undefined, undefined]);
    expect(judged.moves[0]!.pending).toBe("first");
  });

  it("is the same after saving it", () => {
    const { line, cursor } = playAll("c7c5 g1f3", playAll("e2e4 e7e5").line, inGame(1));
    expect(restore(save(line, cursor, "black"), true)).toEqual({ line, cursor, orientation: "black" });
    expect(restore(save(line, { ...cursor, at: 9 }, "white"), true)?.cursor).toEqual(inGame(0));
    expect(restore("{", true)).toBeNull();
    expect(restore(null, true)).toBeNull();
  });

  it("reads a FEN, also without its last fields, or a PGN", () => {
    expect(readFen("4k3/8/8/8/8/8/8/4K3 b")).toBe("4k3/8/8/8/8/8/8/4K3 b - - 0 1");
    expect(readFen("1. e4 e5")).toBeNull();
    expect(readLine("4k3/8/8/8/8/8/8/8 w - - 0 1", true)).toBeNull(); // no white king
    const pgn = '[White "a"]\n[Result "*"]\n\n1. e4 {[%clk 0:09:58]} e5 (1... c5 2. Nf3) 2. Nf3 *';
    expect(sans(readLine(pgn, true)!.moves)).toBe("e4 e5 Nf3");
    expect(readLine("hola", true)).toBeNull();
    expect(readLine("", true)).toBeNull();
  });

  it("writes the line on the board as a PGN that reads back", () => {
    const start = "4k3/P7/8/8/8/8/8/4K3 w - - 0 1";
    const { line, cursor } = playAll("a7a8n e8d7", emptyLine(start));
    const pgn = toPgn(line, cursor);
    expect(pgn).toContain("a8=N");
    expect(readLine(pgn, true)).toEqual(line);
    expect(promotes(start, "a7", "a8")).toBe("white");
    expect(promotes(start, "e1", "e2")).toBeNull();
  });

  it("follows the engine's line and sees how a game ends", () => {
    const { line, cursor } = playAll("e2e4");
    expect(engineMoves(fenAt(line, cursor), "1... e5 2. Nf3").map((m) => m.uci)).toEqual(["e7e5", "g1f3"]);
    const mate = new Chess();
    for (const san of ["f3", "e5", "g4", "Qh4"]) mate.move(san);
    expect(ending(mate.fen())).toBe("Jaque mate: ganan las negras");
    expect(ending(START_FEN)).toBeNull();
  });
});
