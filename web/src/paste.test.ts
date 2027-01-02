import { expect, test } from "vitest";

import { gaveUp, linkOf, looksLikeGame, WAIT_MS } from "./paste";

test("recognises a PGN or a Chess.com game, and nothing else", () => {
  expect(looksLikeGame('[Event "Live Chess"]\n[White "a"]\n\n1. e4 e5')).toBe(true);
  expect(looksLikeGame("https://www.chess.com/game/191611199290")).toBe(true);
  expect(looksLikeGame("mira: https://www.chess.com/es/game/live/123?username=a")).toBe(true);
  expect(looksLikeGame("https://www.chess.com/member/ana")).toBe(false);
  expect(looksLikeGame("no sabía qué hacer [aquí]")).toBe(false);
});

test("waits an hour for a link", () => {
  const waiting = { number: "12", since: 1000 };
  expect(linkOf(waiting)).toBe("https://www.chess.com/game/12");
  expect(gaveUp(waiting, 1000 + WAIT_MS)).toBe(false);
  expect(gaveUp(waiting, 1001 + WAIT_MS)).toBe(true);
});
