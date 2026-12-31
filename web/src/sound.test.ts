import { Chess } from "chess.js";
import { describe, expect, it } from "vitest";
import { soundOf } from "./sound";

const board = (...sans: string[]) => {
  const chess = new Chess();
  for (const san of sans) chess.move(san);
  return chess.fen();
};

describe("soundOf", () => {
  it("tells moves, captures, checks, castling and the end of the game apart", () => {
    expect(soundOf(board(), board("e4"))).toBe("move");
    expect(soundOf(board("e4", "d5"), board("e4", "d5", "exd5"))).toBe("capture");
    expect(soundOf(board("e4", "f5"), board("e4", "f5", "Qh5+"))).toBe("check");
    const open = ["e4", "e5", "Nf3", "Nc6", "Bc4", "Bc5"];
    expect(soundOf(board(...open), board(...open, "O-O"))).toBe("castle");
    expect(soundOf(board("f3", "e5", "g4"), board("f3", "e5", "g4", "Qh4#"))).toBe("end");
  });

  it("is a plain move when taking one back, and nothing when jumping", () => {
    expect(soundOf(board("e4", "d5", "exd5"), board("e4", "d5"))).toBe("move");
    expect(soundOf(board(), board("e4", "e5"))).toBeNull();
    expect(soundOf(board("e4"), board("e4"))).toBeNull();
    expect(soundOf("8/8/8/8/8/8/8/8 w - - 0 1", board())).toBeNull();
  });
});
