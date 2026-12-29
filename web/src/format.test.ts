import { describe, expect, it } from "vitest";

import { errorMessage, parseSse } from "./api";
import {
  evalBarShare,
  formatAcpl,
  formatClock,
  formatDate,
  formatDay,
  formatTimeControl,
  lineText,
  nextSyncPollMs,
  openingName,
  standing,
  syncProgressKey,
  uciSquares,
} from "./format";
import type { Job, SyncResult, SyncStatus } from "./types";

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
    expect(formatTimeControl("1/86400")).toBe("Diaria");
    expect(formatTimeControl(null)).toBe("—");
    expect(formatTimeControl("-")).toBe("—");
  });

  it("formats clocks", () => {
    expect(formatClock(598)).toBe("9:58");
    expect(formatClock(3723)).toBe("1:02:03");
    expect(formatClock(0)).toBe("0:00");
    expect(formatClock(null)).toBe("");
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
    created_at: 1000,
  });
  const sync = (over: Partial<SyncStatus>): SyncStatus => ({
    configured: true,
    interval_hours: 6,
    next_run_at: null,
    job: null,
    users: {},
    ...over,
  });

  it("changes the key with every finished game", () => {
    expect(syncProgressKey(null)).toBeNull();
    expect(syncProgressKey(sync({}))).toBe("");
    const three = syncProgressKey(sync({ job: job("running", 3) }));
    expect(syncProgressKey(sync({ job: job("running", 3) }))).toBe(three);
    expect(syncProgressKey(sync({ job: job("running", 4) }))).not.toBe(three);
    expect(syncProgressKey(sync({ job: job("done", 3) }))).not.toBe(three);
  });

  it("polls fast while running and wakes up for the next sync", () => {
    expect(nextSyncPollMs(sync({ job: job("running", 3) }), 1000)).toBe(1500);
    expect(nextSyncPollMs(sync({ next_run_at: 1005 }), 1000)).toBe(5500);
    expect(nextSyncPollMs(sync({ next_run_at: 990 }), 1000)).toBe(1500);
    expect(nextSyncPollMs(sync({ next_run_at: 99_000 }), 1000)).toBe(60_000);
    expect(nextSyncPollMs(null, 1000)).toBe(60_000);
  });
});

describe("today page", () => {
  it("translates common openings and keeps the rest", () => {
    expect(openingName("Queen's Gambit Declined")).toBe("Gambito de dama");
    expect(openingName("Caro-Kann Defense")).toBe("Caro-Kann");
    expect(openingName("Grob Opening")).toBe("Grob Opening");
    expect(openingName(null)).toBe("Apertura desconocida");
  });

  it("describes how the player stood", () => {
    expect(standing(90)).toBe("ibas ganando");
    expect(standing(50)).toBe("la partida estaba igualada");
    expect(standing(10)).toBe("estabas perdiendo");
  });
});
