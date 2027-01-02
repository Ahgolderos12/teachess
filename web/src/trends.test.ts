import { describe, expect, it } from "vitest";

import { comparePeriods, periodsCaption, periodVerdict } from "./trends";
import type { Period, Periods } from "./types";

const period = (changes: Partial<Period> = {}) =>
  ({
    record: { games: 20, wins: 10, score_pct: 50 },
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
    const both = periods({ rating: 1050, accuracy: 70.5, blunders_per_game: 1.5, time_losses_pct: 30 });
    const rows = comparePeriods(both)!;
    const verdict = (label: string) => rows.find((r) => r.label === label)?.verdict;
    expect(verdict("Precisión")).toBe("same");
    expect(verdict("Errores graves por partida")).toBe("better");
    expect(verdict("Derrotas por tiempo")).toBe("worse");
    expect(periodVerdict(rows, both)).toBe(
      "En parte: mejoras en errores graves, pero empeoras en derrotas por tiempo. Tu ELO ha subido de 1000 a 1050.",
    );
  });

  it("says when the rating has not caught up yet", () => {
    const both = periods({ rating: 1002, accuracy: 75 });
    expect(periodVerdict(comparePeriods(both)!, both)).toBe(
      "Sí: mejoras en precisión. El ELO aún no lo nota: 1002 ahora, 1000 entonces.",
    );
  });

  it("leaves out what has too few cases, and everything with too few games", () => {
    const both = periods({ winning_games: 2 });
    const rows = comparePeriods(both)!;
    expect(rows.some((r) => r.label === "Ventajas que acabas ganando")).toBe(false);
    expect(periodVerdict(rows, both)).toBe("Juegas prácticamente igual que antes. Tu ELO sigue igual: 1000.");
    expect(comparePeriods(periods({}, { analysed: 9 }))).toBeNull();
  });

  it("says which games it compares", () => {
    expect(periodsCaption(periods({}))).toBe("20 partidas, frente a 20 partidas de los 3 meses anteriores.");
    expect(periodsCaption({ ...periods({}), adjacent: false })).toContain("de julio a octubre de 2026, la última época");
  });
});
