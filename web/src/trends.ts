import { PHASE_LABELS, PHASES, TIME_CLASS_LABELS } from "./format";
import type { Period, Periods, Phase } from "./types";

const FEWEST = 10; // analysed games in each period; fewer say nothing
const FEWEST_CASES = 5; // winning or lost games behind a percentage

interface Metric {
  label: string;
  name: string; // inside a sentence
  value: (p: Period) => number | null;
  digits: number;
  unit?: string;
  noise: number; // smaller differences say nothing
  lessIsBetter?: boolean;
}

export interface Comparison extends Metric {
  before: number;
  now: number;
  verdict: "better" | "worse" | "same";
}

const PHASE_NAMES: Record<Phase, string> = { opening: "la apertura", middlegame: "el medio juego", endgame: "el final" };

const METRICS: Metric[] = [
  { label: "Puntos que consigues", name: "resultados", value: (p) => p.record.score_pct, digits: 0, unit: " %", noise: 4 },
  { label: "Precisión", name: "precisión", value: (p) => p.accuracy, digits: 1, noise: 1 },
  {
    label: "Errores graves por partida",
    name: "errores graves",
    value: (p) => p.blunders_per_game,
    digits: 1,
    noise: 0.2,
    lessIsBetter: true,
  },
  ...PHASES.map(
    (phase): Metric => ({
      label: `Errores cada 100 jugadas: ${PHASE_LABELS[phase].toLowerCase()}`,
      name: PHASE_NAMES[phase],
      value: (p) => p.serious_by_phase[phase],
      digits: 1,
      noise: 1,
      lessIsBetter: true,
    }),
  ),
  {
    label: "Ventajas que acabas ganando",
    name: "rematar ventajas",
    value: (p) => (p.winning_games >= FEWEST_CASES ? p.conversion_pct : null),
    digits: 0,
    unit: " %",
    noise: 5,
  },
  {
    label: "Derrotas por tiempo",
    name: "derrotas por tiempo",
    value: (p) => (p.losses >= FEWEST_CASES ? p.time_losses_pct : null),
    digits: 0,
    unit: " %",
    noise: 5,
    lessIsBetter: true,
  },
];

/** What changed between both periods; null without enough analysed games in each. */
export function comparePeriods({ recent, previous, time_class }: Periods): Comparison[] | null {
  if (recent.analysed < FEWEST || previous.analysed < FEWEST) return null;
  const rating: Metric = {
    label: `ELO en ${(TIME_CLASS_LABELS[time_class ?? ""] ?? "").toLowerCase()}`,
    name: "ELO",
    value: (p) => p.rating,
    digits: 0,
    noise: 10,
  };
  return [rating, ...METRICS].flatMap((metric) => {
    const now = metric.value(recent);
    const before = metric.value(previous);
    if (now === null || before === null) return [];
    const change = now - before;
    const verdict =
      Math.abs(change) < metric.noise ? "same" : change > 0 !== (metric.lessIsBetter ?? false) ? "better" : "worse";
    return [{ ...metric, now, before, verdict }];
  });
}

const LIST = new Intl.ListFormat("es", { type: "conjunction" });

/** "Mejoras en ELO y precisión. Empeoras en el final." */
export function periodVerdict(rows: Comparison[]): string {
  const names = (verdict: Comparison["verdict"]) => rows.filter((r) => r.verdict === verdict).map((r) => r.name);
  const better = names("better");
  const worse = names("worse");
  if (!better.length && !worse.length) return "Juegas prácticamente igual que en los tres meses anteriores.";
  return [better.length && `Mejoras en ${LIST.format(better)}.`, worse.length && `Empeoras en ${LIST.format(worse)}.`]
    .filter(Boolean)
    .join(" ");
}
