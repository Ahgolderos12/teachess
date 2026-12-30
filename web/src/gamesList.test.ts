import { describe, expect, it } from "vitest";

import { shortExplanation } from "./format";
import { parseSort, searchGames, sortGames } from "./gamesList";
import type { GameRow } from "./types";

const game = (id: number, values: Partial<GameRow> & { accuracy?: number }): GameRow =>
  ({
    id,
    opponent: "Bob",
    opening: null,
    played_at: "2026-10-01T10:00:00+00:00",
    sort_date: "2026-10-01T10:00:00+00:00",
    user_elo: null,
    opponent_elo: null,
    summary: values.accuracy === undefined ? null : { accuracy: values.accuracy },
    ...values,
  }) as GameRow;

const GAMES = [
  game(1, { opponent: "Ángel", opening: "Caro-Kann Defense", accuracy: 70, opponent_elo: 1010 }),
  game(2, { opponent: "bruno", opening: "Queens Gambit Declined", sort_date: "2026-11-01" }),
  game(3, { opponent: "Carla", accuracy: 92.5, opponent_elo: 995, sort_date: "2026-09-01" }),
];
const ids = (games: GameRow[]) => games.map((g) => g.id);

describe("games list", () => {
  it("searches by rival and by opening, in Spanish or as in the PGN", () => {
    expect(ids(searchGames(GAMES, "angel"))).toEqual([1]);
    expect(ids(searchGames(GAMES, "caro kann"))).toEqual([1]);
    expect(ids(searchGames(GAMES, "gambito dama"))).toEqual([2]);
    expect(ids(searchGames(GAMES, "declined BRUNO"))).toEqual([2]);
    expect(ids(searchGames(GAMES, "  "))).toEqual([1, 2, 3]);
    expect(searchGames(GAMES, "siciliana")).toEqual([]);
  });

  it("sorts in both directions, leaving games without the figure last", () => {
    expect(ids(sortGames(GAMES, "date", "desc"))).toEqual([2, 1, 3]);
    expect(ids(sortGames(GAMES, "opponent", "asc"))).toEqual([1, 2, 3]);
    expect(ids(sortGames(GAMES, "accuracy", "desc"))).toEqual([3, 1, 2]);
    expect(ids(sortGames(GAMES, "accuracy", "asc"))).toEqual([1, 3, 2]);
    expect(ids(sortGames(GAMES, "rival_elo", "asc"))).toEqual([3, 1, 2]);
    expect(ids(sortGames(GAMES, "opening", "desc"))).toEqual([2, 1, 3]);
  });

  it("reads the order from the address", () => {
    expect(parseSort(null, null)).toEqual(["date", "desc"]);
    expect(parseSort("opponent", null)).toEqual(["opponent", "asc"]);
    expect(parseSort("accuracy", "asc")).toEqual(["accuracy", "asc"]);
    expect(parseSort("toString", "sideways")).toEqual(["date", "desc"]);
  });
});

describe("shortExplanation", () => {
  it("leaves out the closing detail only", () => {
    expect(shortExplanation("Deja el alfil de e7 suelto: cae con Rxe7+ (al final, un peón).")).toBe(
      "Deja el alfil de e7 suelto: cae con Rxe7+.",
    );
    expect(shortExplanation("Permite mate en una jugada.")).toBe("Permite mate en una jugada.");
  });
});
