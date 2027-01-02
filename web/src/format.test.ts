import { describe, expect, it } from "vitest";

import { errorMessage, parseSse } from "./api";
import {
  bookExitLabel,
  bookExitText,
  evalBarShare,
  formatAcpl,
  formatDate,
  formatDay,
  formatTimeControl,
  lineText,
  nextSyncPollMs,
  openingName,
  standing,
  syncProgressKey,
  uciSquares,
  pieceAt,
  formatShortDate,
  timeClassOf,
} from "./format";
import type { Job, SyncResult, SyncStatus } from "./types";

describe("leaving the opening book", () => {
  const book = {
    eco: "B10",
    name: "Caro-Kann Defense",
    last_ply: 2,
    exit_ply: 3,
    exit_by_user: true,
    alternatives: ["Nc3", "Nf3", "d4"],
  };

  it("says who leaves it and with which move", () => {
    expect(bookExitLabel(book, { label: "2. ", san: "h4" })).toBe("Con 2. h4 te sales del libro");
    expect(bookExitLabel({ ...book, exit_by_user: false }, { label: "2...", san: "h5" })).toBe(
      "Con 2...h5 tu rival se sale del libro",
    );
  });

  it("names the known moves, a few at most", () => {
    expect(bookExitText(book)).toBe("Te sales del libro de aperturas. Lo conocido era Nc3, Nf3 o d4.");
    expect(bookExitText({ ...book, alternatives: ["a3", "a4", "b3", "b4", "c3"] })).toContain("a3, a4, b3 o b4.");
    expect(bookExitText({ ...book, alternatives: [] })).toBe(
      "Te sales del libro: la línea conocida acababa aquí.",
    );
  });
});

describe("format", () => {
  it("formats dates in Spanish order", () => {
    expect(formatDate("2026-10-14T13:30:31+00:00")).toBe("14/10/2026");
    expect(formatDate("2026-10-01")).toBe("01/10/2026");
    expect(formatDate(null)).toBe("—");
    expect(formatDate("not a date")).toBe("not a date");
  });

  it("writes days with the month in Spanish", () => {
    expect(formatDay("2026-12-31")).toBe("31 de diciembre");
    expect(formatDay(null)).toBe("fecha desconocida");
  });

  it("formats time controls", () => {
    expect(formatTimeControl("600+5")).toBe("10+5");
    expect(formatTimeControl("180")).toBe("3 min");
    expect(formatTimeControl("90+30")).toBe("1.5+30");
    expect(formatTimeControl("30")).toBe("30s");
    expect(formatTimeControl("1/86400")).toBe("Diaria 1 día");
    expect(formatTimeControl("1/259200")).toBe("Diaria 3 días");
    expect(formatTimeControl(null)).toBe("—");
    expect(formatTimeControl("-")).toBe("—");
  });

  it("formats ACPL", () => {
    expect(formatAcpl(56.6)).toBe("57");
    expect(formatAcpl(null)).toBe("—");
  });

  it("parses UCI moves into squares", () => {
    expect(uciSquares("e2e4")).toEqual(["e2", "e4"]);
    expect(uciSquares("e7e8q")).toEqual(["e7", "e8"]);
    expect(uciSquares("xx")).toBeNull();
    expect(uciSquares(null)).toBeNull();
  });

  it("keeps both sides of the eval bar visible", () => {
    expect(evalBarShare(100)).toBe(97);
    expect(evalBarShare(0)).toBe(3);
    expect(evalBarShare(52.5)).toBe(52.5);
  });
});

describe("api helpers", () => {
  it("reads FastAPI error bodies", () => {
    expect(errorMessage({ detail: "No existe la partida 4." }, 404)).toBe("No existe la partida 4.");
    expect(errorMessage({ detail: [{ msg: "a" }, { msg: "b" }] }, 422)).toBe("a · b");
    expect(errorMessage(null, 500)).toBe("Error del servidor (500).");
  });

  it("parses server-sent events across chunks", () => {
    const first = parseSse('data: {"type":"text","text":"Ho"}\n\ndata: {"type":"te');
    expect(first.events).toEqual([{ type: "text", text: "Ho" }]);
    const second = parseSse(first.rest + 'xt","text":"la"}\n\n');
    expect(second.events).toEqual([{ type: "text", text: "la" }]);
    expect(second.rest).toBe("");
    expect(parseSse("data: {broken}\n\n").events).toEqual([]);
  });
});

describe("lineText", () => {
  it("numbers a line from either side", () => {
    const black = "r2q1rk1/p4pbp/2b1n1p1/8/1pQ5/3PB3/1PP1NPPP/1R3RK1 b - - 5 20";
    expect(lineText(black, ["Qd6", "Qxb4", "Bxe2"])).toBe("20... Qd6 21. Qxb4 Bxe2");
    expect(lineText("8/8/8/8/8/8/8/K6k w - - 0 3", ["Kb2"])).toBe("3. Kb2");
    expect(lineText(black, [])).toBe("");
  });
});

describe("sync polling", () => {
  const job = (status: Job["status"], current: number): Job<SyncResult> => ({
    id: "a1",
    kind: "sync",
    status,
    current,
    total: 50,
    message: "",
    result: null,
    error: null,
    game_id: null,
    created_at: 1000,
  });
  const sync = (over: Partial<SyncStatus>): SyncStatus => ({
    configured: true,
    interval_hours: 6,
    next_run_at: null,
    checked_at: null,
    job: null,
    users: {},
    refining: 0,
    history: null,
    ...over,
  });

  it("changes the key with every finished game", () => {
    expect(syncProgressKey(null)).toBeNull();
    expect(syncProgressKey(sync({}))).toBe("");
    const three = syncProgressKey(sync({ job: job("running", 3) }));
    expect(syncProgressKey(sync({ job: job("running", 3) }))).toBe(three);
    expect(syncProgressKey(sync({ job: job("running", 4) }))).not.toBe(three);
    expect(syncProgressKey(sync({ job: job("done", 3) }))).not.toBe(three);
    const refining = syncProgressKey(sync({ job: job("done", 3), refining: 2 }));
    expect(syncProgressKey(sync({ job: job("done", 3), refining: 1 }))).not.toBe(refining);
  });

  it("moves in steps for the lists while the queue is long", () => {
    const key = (refining: number, history: number | null = null) =>
      syncProgressKey(sync({ refining, history }), 20);
    expect(key(1399)).toBe(key(1385));
    expect(key(1380)).not.toBe(key(1381));
    expect(key(3)).not.toBe(key(2));
    expect(key(0, 100)).toBe(key(0, 180));
    expect(key(0, 200)).not.toBe(key(0, 180));
  });

  it("polls fast while running and wakes up for the next sync", () => {
    expect(nextSyncPollMs(sync({ job: job("running", 3) }), 1000)).toBe(1500);
    expect(nextSyncPollMs(sync({ next_run_at: 1005 }), 1000)).toBe(5500);
    expect(nextSyncPollMs(sync({ next_run_at: 990 }), 1000)).toBe(1500);
    expect(nextSyncPollMs(sync({ next_run_at: 99_000 }), 1000)).toBe(60_000);
    expect(nextSyncPollMs(null, 1000)).toBe(60_000);
    expect(nextSyncPollMs(sync({ refining: 2, next_run_at: 99_000 }), 1000)).toBe(1500);
    expect(nextSyncPollMs(sync({ history: 0, next_run_at: 99_000 }), 1000)).toBe(1500);
  });
});

describe("today page", () => {
  it("translates common openings and keeps the rest", () => {
    expect(openingName("Queen's Gambit Declined")).toBe("Gambito de dama");
    expect(openingName("Caro-Kann Defense")).toBe("Caro-Kann");
    expect(openingName("Giuoco Piano Game 4.O O")).toBe("Italiana");
    expect(openingName("Nimzowitsch Larsen Attack")).toBe("Ataque Larsen");
    expect(openingName("Zaire Defense: Main Line")).toBe("Defensa Zaire");
    expect(openingName(null)).toBe("Apertura desconocida");
  });

  it("describes how the player stood", () => {
    expect(standing(90)).toBe("ibas ganando");
    expect(standing(50)).toBe("la partida estaba igualada");
    expect(standing(10)).toBe("estabas perdiendo");
  });
});

describe("pieceAt", () => {
  it("reads one square of a FEN", () => {
    const fen = "4k3/1p3ppp/p7/1N6/8/8/PP3PPP/4K3 b - - 1 1";
    expect(["b5", "b7", "h7", "a8", "c5"].map((s) => pieceAt(fen, s))).toEqual(["N", "p", "p", null, null]);
  });
});

it("tells the speed of a time control", () => {
  const speeds = ["60", "180+2", "600", "300+10", "1/86400", "-", null].map(timeClassOf);
  expect(speeds).toEqual(["bullet", "blitz", "rapid", "rapid", "daily", null, null]);
});

it("writes short dates, with the year only when it is not obvious", () => {
  const now = new Date(2027, 0, 20);
  expect(formatShortDate("2027-01-03", now)).toBe("3 ene");
  expect(formatShortDate("2026-12-24", now)).toBe("24 dic");
  expect(formatShortDate("2026-01-24", now)).toBe("24 ene 2026");
});
