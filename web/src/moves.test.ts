import { describe, expect, it } from "vitest";

import { splitMoves } from "./moves";

/** "N:white" for each piece found, and the text put back together. */
function read(text: string, color: "white" | "black" | null = null) {
  const parts = splitMoves(text, color);
  return {
    pieces: parts.flatMap((p) => (typeof p === "string" ? [] : [`${p.piece}:${p.color}`])),
    text: parts.map((p) => (typeof p === "string" ? p : p.before + p.piece + p.after)).join(""),
  };
}

describe("moves in a text", () => {
  it("takes the side from the numbering", () => {
    expect(read("17.Na4").pieces).toEqual(["N:white"]);
    expect(read("17...Na4").pieces).toEqual(["N:black"]);
    expect(read("20... Qd6 21. Qxd6+ Bxd6 22. O-O Rfe8").pieces).toEqual([
      "Q:black",
      "Q:white",
      "B:black",
      "R:black",
    ]);
    expect(read("1. e4 Nf6 2. e5 Nd5").pieces).toEqual(["N:black", "N:black"]);
  });

  it("uses the given side when nothing is numbered, also after a line", () => {
    expect(read("Permite Qxd6: cae con Nbxd7#.", "black").pieces).toEqual(["Q:black", "N:black"]);
    expect(read("Tras 5. Nf3 lo mejor es Bg4", "black").pieces).toEqual(["N:white", "B:black"]);
    expect(read("Permite Qxd6").pieces).toEqual(["Q:null"]);
  });

  it("marks the promoted piece, but not pawns, castling or words", () => {
    expect(splitMoves("exd8=Q+", "white")).toEqual([
      { before: "exd8=", piece: "Q", after: "+", color: "white" },
    ]);
    for (const text of ["e4", "O-O-O", "—", "", "Rival en Be2x", "ANe4", "7.5 %"]) {
      expect(splitMoves(text)).toEqual(text ? [text] : []);
    }
  });

  it("keeps the text as it was", () => {
    const text = "La partida se decidió en 17.Na4: cayó del 60 al 20 %. Mejor Rad1, y gxf8=N.";
    expect(read(text).text).toBe(text);
  });
});
