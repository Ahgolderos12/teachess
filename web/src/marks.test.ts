import { describe, expect, it } from "vitest";

import { BEST_ARROW, drawableMarks, drawMarks, firstView, MOTIF_COLORS, type JudgedMove, PLAYED_ARROW, showMove, triedMove, withBestArrow } from "./marks";
import type { CreatedTactic, Explanation, ExplanationMarks, MoveEvaluation } from "./types";

const HANGING: ExplanationMarks = {
  position: "after",
  fen: "4k3/1p3ppp/p7/1N6/8/8/PP3PPP/4K3 b - - 1 1",
  path: "",
  arrows: [{ from: "a6", to: "b5", role: "reply" }],
  squares: [{ square: "b5", role: "target" }],
};

const explain = (changes: Partial<Explanation> = {}): Explanation => ({
  reason: "hangs_moved_piece",
  text: "Deja el caballo de b5 sin defensa: lo aprovecha axb5.",
  line: "1... axb5",
  moves: 1,
  reveals_best: false,
  marks: HANGING,
  sequence: null,
  ...changes,
});

describe("explanation marks", () => {
  it("draws the reply in red and rings the piece that falls", () => {
    const { arrows, squareStyles } = drawMarks(HANGING, false);
    expect(arrows).toEqual([{ startSquare: "a6", endSquare: "b5", color: PLAYED_ARROW }]);
    expect(Object.keys(squareStyles)).toEqual(["b5"]);
    expect(squareStyles.b5!.boxShadow).toContain(PLAYED_ARROW);
  });

  it("shows a missed chance in green", () => {
    const { arrows, squareStyles } = drawMarks(
      { ...HANGING, position: "before", arrows: [{ from: "a6", to: "b5", role: "best" }] },
      true,
    );
    expect(arrows[0]!.color).toBe(BEST_ARROW);
    expect(squareStyles.b5!.boxShadow).toContain(BEST_ARROW);
  });

  it("draws nothing when no motive was found", () => {
    expect(drawableMarks(explain({ reason: "positional" }))).toBeNull();
    expect(drawableMarks(null)).toBeNull();
    expect(drawableMarks(explain())).toBe(HANGING);
  });

  it("opens the reason by itself only if it is on the same board, or at a critical moment", () => {
    const later = explain({ marks: { ...HANGING, position: "line" } });
    expect(firstView(explain())).toBe("why");
    expect(firstView(later)).toBe("game");
    expect(firstView(later, true)).toBe("why");
    expect(firstView(explain({ reason: "positional" }), true)).toBe("best");
    expect(firstView(null)).toBe("game");
  });
});

describe("board of a move", () => {
  const FEN = "4k3/1p3ppp/p7/8/8/2N5/PP3PPP/4K3 w - - 0 1";
  const move: JudgedMove = {
    fenBefore: FEN,
    fenAfter: HANGING.fen,
    uci: "c3b5",
    bestUci: "e1e2",
    failed: true,
    explanation: explain(),
  };

  it("shows the board each view belongs to", () => {
    expect(showMove(move, "game")).toMatchObject({ fen: HANGING.fen, position: "after", arrows: [] });
    expect(showMove(move, "why")).toMatchObject({ fen: HANGING.fen, view: "why" });
    const best = showMove(move, "best");
    expect(best).toMatchObject({ fen: FEN, position: "before" });
    expect(best.arrows.map((a) => a.color)).toEqual([PLAYED_ARROW, BEST_ARROW]);
    expect(showMove({ ...move, failed: false }, "best").arrows.map((a) => a.color)).toEqual([BEST_ARROW]);
  });

  it("draws by itself what the move has just created", () => {
    const created: CreatedTactic = {
      motif: "pin",
      text: "Clavada: el caballo de c6 queda clavado contra el rey.",
      marks: {
        ...HANGING,
        arrows: [{ from: "b5", to: "e8", role: "pin" }],
        squares: [{ square: "b5", role: "attacker" }, { square: "c6", role: "pinned" }],
      },
    };
    const good = { ...move, failed: false, explanation: null, created };
    const { arrows, squareStyles, icons } = showMove(good, "game");
    expect(arrows).toEqual([
      { startSquare: "b5", endSquare: "e8", color: MOTIF_COLORS.pin, motif: "pin", via: "c6" },
    ]);
    expect(squareStyles).toEqual({});
    expect(icons).toEqual([{ motif: "pin", square: "b5", targets: ["e8"] }]);
    expect(showMove(good, "best").squareStyles).toEqual({}); // that board is another one
  });

  it("follows the explanation to the piece that falls", () => {
    const steps = [
      { san: "axb5", uci: "a6b5", fen: "one", created: null },
      { san: "Ke2", uci: "e1e2", fen: "two", created: null },
      { san: "b4", uci: "b5b4", fen: "three", created: null },
    ];
    const told = { ...move, explanation: explain({ sequence: { start_fen: HANGING.fen, steps } }) };
    expect(showMove(told, "why")).toMatchObject({ fen: HANGING.fen, position: "after", line: { at: 0 } });
    const first = showMove(told, "why", 1); // the player's turn: only the move just made
    expect(first).toMatchObject({ fen: "one", position: "line", arrows: [], line: { at: 1 } });
    expect(Object.keys(first.squareStyles)).toEqual(["a6", "b5"]);
    expect(showMove(told, "why", 2).arrows).toMatchObject([{ startSquare: "b5", endSquare: "b4" }]);
    expect(showMove(told, "why", 9)).toMatchObject({ fen: "three", arrows: [] });
  });

  it("shows a blow coming on the board after the mistake, and what it hits one step later", () => {
    const arrows: ExplanationMarks["arrows"] = [
      { from: "b4", to: "a6", role: "fork" },
      { from: "b4", to: "c2", role: "fork" },
    ];
    const marks: ExplanationMarks = { ...HANGING, position: "line", fen: "one", arrows, squares: [] };
    const created: CreatedTactic = { motif: "fork", text: "Ataque doble", marks };
    const sequence = { start_fen: HANGING.fen, steps: [{ san: "Nb4", uci: "d5b4", fen: "one", created }] };
    const forked = { ...move, explanation: explain({ reason: "allows_fork", marks, sequence }) };
    expect(firstView(forked.explanation)).toBe("why");
    expect(showMove(forked, "why")).toMatchObject({
      position: "after",
      arrows: [{ startSquare: "d5", endSquare: "b4", color: MOTIF_COLORS.fork }],
      icons: [{ motif: "fork", square: "d5", targets: ["b4"] }],
    });
    const hit = showMove(forked, "why", 1);
    expect(hit.arrows).toHaveLength(2);
    expect(hit.icons).toEqual([{ motif: "fork", square: "b4", targets: ["a6", "c2"] }]); // one for the whole fork
  });

  it("can follow Stockfish's line when no motive was found, without opening it alone", () => {
    const sequence = { start_fen: HANGING.fen, steps: [{ san: "axb5", uci: "a6b5", fen: "one", created: null }] };
    const vague = { ...move, explanation: explain({ reason: "positional", sequence }) };
    expect(firstView(vague.explanation)).toBe("game");
    expect(showMove(vague, "why")).toMatchObject({ view: "why", squareStyles: {}, line: { at: 0 } });
  });

  it("adds the best move only on the board after the move", () => {
    const after = withBestArrow(showMove(move, "why"), "e1e2");
    expect(after.arrows.map((a) => a.color)).toEqual([PLAYED_ARROW, BEST_ARROW]);
    const best = showMove(move, "best");
    expect(withBestArrow(best, "e1e2")).toBe(best);
  });

  it("falls back to the game when there is nothing to show", () => {
    const good = { ...move, bestUci: "c3b5", failed: false, explanation: null };
    expect(showMove(good, "why")).toMatchObject({ view: "game", canWhy: false });
    expect(showMove(good, "best")).toMatchObject({ view: "game", canBest: false });
  });

  it("reads a tried move from Stockfish's answer", () => {
    const result = { best_move: "Ke2", classification: "blunder", explanation: explain() } as MoveEvaluation;
    expect(triedMove(FEN, "Nb5", result)).toEqual(move);
  });
});
