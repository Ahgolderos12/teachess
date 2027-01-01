import { describe, expect, it } from "vitest";

import { comparePeriods, periodVerdict } from "./trends";
import type { Period, Periods } from "./types";

const period = (changes: Partial<Period> = {}) =>
  ({
    record: { games: 20, score_pct: 50 },
    analysed: 20,
    rating: 1000,
    accuracy: 70,
    blunders_per_game: 2,
    serious_by_phase: { opening: 3, middlegame: 8, endgame: null },
    conversion_pct: 60,
    winning_games: 10,
    time_losses_pct: 20,
    losses: 10,
    ...changes,
  }) as Period;
const periods = (recent: Partial<Period>, previous: Partial<Period> = {}): Periods => ({
  months: 3,
  time_class: "rapid",
  recent: period(recent),
  previous: period(previous),
  previous_since: "2026-07-01",
  previous_until: "2026-10-01",
  adjacent: true,
});

describe("comparePeriods", () => {
  it("knows which way each figure is better, and ignores noise", () => {
    const rows = comparePeriods(periods({ rating: 1050, accuracy: 70.5, blunders_per_game: 1.5, time_losses_pct: 30 }))!;
    const verdict = (label: string) => rows.find((r) => r.label === label)?.verdict;
    expect(verdict("ELO en rápidas")).toBe("better");
    expect(verdict("Precisión")).toBe("same");
    expect(verdict("Errores graves por partida")).toBe("better");
    expect(verdict("Derrotas por tiempo")).toBe("worse");
    expect(periodVerdict(rows)).toBe("Mejoras en ELO y errores graves. Empeoras en derrotas por tiempo.");
  });

  it("leaves out what has too few cases, and everything with too few games", () => {
    const rows = comparePeriods(periods({ winning_games: 2 }))!;
    expect(rows.some((r) => r.label === "Ventajas que acabas ganando" || r.label.includes("final"))).toBe(false);
    expect(periodVerdict(rows)).toContain("prácticamente igual");
    expect(comparePeriods(periods({}, { analysed: 9 }))).toBeNull();
  });
});
