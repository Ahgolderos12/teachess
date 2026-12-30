import { describe, expect, it } from "vitest";

import { type ChatTurn, follow } from "./teacherChat";
import type { CoachEvent, TeacherBoard } from "./types";

const EMPTY: ChatTurn = { asked: "¿Por qué?", parts: [], tool: null, error: null, done: false };
const BOARD = { fen: "x", orientation: "white", arrow: null, caption: "" } as unknown as TeacherBoard;

describe("the Teacher's answer", () => {
  it("keeps text and boards in the order they arrive", () => {
    const events: CoachEvent[] = [
      { type: "tool", name: "show_position" },
      { type: "text", text: "Mira " },
      { type: "text", text: "esto:" },
      { type: "board", board: BOARD },
      { type: "text", text: "\n\n¿Qué jugarías?" },
    ];
    const turn = events.reduce(follow, EMPTY);
    expect(turn.parts).toEqual([
      { kind: "text", text: "Mira esto:" },
      { kind: "board", board: BOARD },
      { kind: "text", text: "¿Qué jugarías?" },
    ]);
    expect(turn.tool).toBeNull();
  });

  it("keeps what was written when something fails", () => {
    const turn = follow(follow(EMPTY, { type: "text", text: "Hola" }), { type: "error", message: "Uy" });
    expect(turn.error).toBe("Uy");
    expect(turn.parts).toHaveLength(1);
  });
});
