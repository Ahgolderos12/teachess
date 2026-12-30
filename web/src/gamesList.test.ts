import { describe, expect, it } from "vitest";

import { shortExplanation } from "./format";
import {
  formHeadline,
  gameToReview,
  groupByDate,
  parseSort,
  searchGames,
  sortGames,
} from "./gamesList";
import type { GameRow } from "./types";

const game = (id: number, values: Partial<GameRow> & { accuracy?: number }): GameRow =>
  ({
    id,
    opponent: "Bob",
    user_color: "white",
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
    expect(ids(searchGames(GAMES, "caro kann blancas"))).toEqual([1]);
    expect(ids(searchGames(GAMES, "caro kann negras"))).toEqual([]);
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

describe("grouping and form", () => {
  const played = (id: number, played_at: string | null, user_result: GameRow["user_result"] = "win") =>
    game(id, { played_at, user_result });

  it("groups by today, yesterday, the last week and then by month", () => {
    const groups = groupByDate(
      [
        played(1, "2026-12-30T09:00:00"),
        played(2, "2026-12-29T23:50:00", "loss"),
        played(3, "2026-12-26", "draw"),
        played(4, "2026-12-01T10:00:00"),
        played(5, "2026-11-30T10:00:00"),
        played(6, null),
      ],
      new Date("2026-12-30T12:00:00"),
    );
    expect(groups.map((g) => g.title)).toEqual([
      "Hoy", "Ayer", "Últimos 7 días", "Diciembre de 2026", "Noviembre de 2026", "Sin fecha",
    ]);
    expect(groups[1]!.record).toMatchObject({ games: 1, wins: 0, losses: 1 });
  });

  it("tells streaks and, without one, the last ten games", () => {
    const form = (results: string) =>
      formHeadline([...results].map((r, i) => played(i, null, r === "w" ? "win" : r === "l" ? "loss" : "draw")));
    expect(form("wwl")).toBe("Llevas 2 victorias seguidas");
    expect(form("lllw")).toBe("3 derrotas seguidas: toca repasar");
    expect(form("wlw")).toBe("Has ganado 2 de 3");
    expect(form("lwlwlwlwlww")).toBe("Has ganado 5 de las 10 últimas");
    expect(form("")).toBe("");
  });

  it("suggests reviewing an advantage that slipped before a plain loss", () => {
    const own = { by_user: true } as GameRow["moment"];
    const rival = { by_user: false } as GameRow["moment"];
    const loss = game(1, { user_result: "loss", moment: own });
    const slipped = game(2, { user_result: "draw", moment: own, slipped: true });
    const luck = game(3, { user_result: "draw", moment: rival, slipped: true });
    expect(gameToReview([luck, loss, slipped])?.id).toBe(2);
    expect(gameToReview([luck, loss])?.id).toBe(1);
    expect(gameToReview([luck, game(4, { user_result: "win", moment: own })])).toBeNull();
  });
});
