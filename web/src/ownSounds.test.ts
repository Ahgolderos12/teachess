import { describe, expect, it } from "vitest";
import { matchFiles } from "./ownSounds";

const match = (...names: string[]) => {
  const { found, left } = matchFiles(names);
  return {
    found: Object.fromEntries([...found].map(([action, i]) => [action, names[i]])),
    left: left.map((i) => names[i]),
  };
};

describe("matchFiles", () => {
  it("pairs files with actions by their usual names", () => {
    expect(
      match("game-end.webm", "move-self.mp3", "capture.mp3", "castle.mp3", "move-check.mp3", "promote.mp3", "notify.mp3"),
    ).toEqual({
      found: {
        move: "move-self.mp3",
        capture: "capture.mp3",
        castle: "castle.mp3",
        check: "move-check.mp3",
        promote: "promote.mp3",
        end: "game-end.webm",
      },
      left: ["notify.mp3"],
    });
  });

  it("does not mind capitals, copies or the order, and takes the best name", () => {
    expect(match("Move-Opponent.mp3", "MOVE_SELF (1).MP3")).toEqual({
      found: { move: "MOVE_SELF (1).MP3" },
      left: ["Move-Opponent.mp3"],
    });
    expect(match("premove.mp3", "game-start.mp3")).toEqual({ found: {}, left: ["premove.mp3", "game-start.mp3"] });
  });
});
