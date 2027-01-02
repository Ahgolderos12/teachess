import { Chess } from "chess.js";
import { describe, expect, it } from "vitest";
import { isStepBack, leadingSilence, soundOf } from "./sound";
import { renderChime } from "./synth";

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
    expect(soundOf("8/P6k/8/8/8/8/8/K7 w - - 0 1", "Q7/7k/8/8/8/8/8/K7 b - - 0 1")).toBe("promote");
  });

  it("is a plain move when taking one back, and nothing when jumping", () => {
    expect(soundOf(board("e4", "d5", "exd5"), board("e4", "d5"))).toBe("move");
    expect(soundOf(board(), board("e4", "e5"))).toBeNull();
    expect(soundOf(board("e4"), board("e4"))).toBeNull();
    expect(soundOf("8/8/8/8/8/8/8/8 w - - 0 1", board())).toBeNull();
  });
});

describe("isStepBack", () => {
  it("only holds for taking back the last move", () => {
    expect(isStepBack(board("e4", "d5"), board("e4"))).toBe(true);
    expect(isStepBack(board("e4"), board("e4", "d5"))).toBe(false);
    expect(isStepBack(board("e4", "d5"), board())).toBe(false);
    expect(isStepBack(board("e4"), board("e4"))).toBe(false);
  });
});

describe("renderChime", () => {
  it("is heard at once, without clipping, and ends in silence", () => {
    const samples = renderChime(44100);
    const loudest = (from: number, to: number) =>
      samples.slice(from, to).reduce((most, value) => Math.max(most, Math.abs(value)), 0);
    expect(samples.every(Number.isFinite)).toBe(true);
    expect(loudest(0, samples.length)).toBeLessThan(0.7);
    expect(loudest(0, 900)).toBeGreaterThan(0.1); // the first 20 ms
    expect(loudest(samples.length - 200, samples.length)).toBeLessThan(0.01);
  });
});

describe("leadingSilence", () => {
  it("skips what comes before the knock", () => {
    expect(leadingSilence(Float32Array.of(0, 0.001, 0.5, 0), 2)).toBe(1);
    expect(leadingSilence(Float32Array.of(0.5), 2)).toBe(0);
    expect(leadingSilence(Float32Array.of(0, 0), 2)).toBe(0);
  });
});
