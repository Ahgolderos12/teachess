import { describe, expect, it } from "vitest";

import { EMPTY_BOARD, movePiece, parseSetup, possiblePassant, put, toFen } from "./editor";

const START = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";

describe("position editor", () => {
  it("reads a FEN and writes it back", () => {
    expect(toFen(parseSetup(START))).toBe(START);
    const passant = "rnbqkbnr/ppp1pppp/8/3pP3/8/8/PPPP1PPP/RNBQKBNR w KQkq d6 0 3";
    expect(toFen(parseSetup(passant))).toBe(passant);
  });

  it("drops the castlings and the capture en passant that the pieces no longer allow", () => {
    const setup = parseSetup("rnbqkbnr/ppp1pppp/8/3pP3/8/8/PPPP1PPP/RNBQKBNR w KQkq d6 0 3");
    const moved = { ...setup, pieces: put(movePiece(setup.pieces, "h1", "h3"), "e5", null) };
    expect(toFen(moved).split(" ").slice(1, 4)).toEqual(["w", "Qkq", "-"]);
    expect(possiblePassant(setup.pieces, "white")).toEqual(["d6"]);
    expect(possiblePassant(setup.pieces, "black")).toEqual([]);
  });

  it("never leaves two kings of a colour", () => {
    expect(put(EMPTY_BOARD, "g1", "K")).toEqual({ g1: "K", e8: "k" });
    expect(movePiece(EMPTY_BOARD, "e1", "e8")).toEqual({ e8: "K" });
  });
});
