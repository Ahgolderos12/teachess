import { formatNumber, winPct } from "./format";
import type { Period, Periods } from "./types";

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

const METRICS: Metric[] = [
  { label: "Partidas ganadas", name: "resultados", value: (p) => winPct(p.record), digits: 0, unit: " %", noise: 4 },
  { label: "Precisión", name: "precisión", value: (p) => p.accuracy, digits: 1, noise: 1 },
  {
    label: "Errores graves por partida",
    name: "errores graves",
    value: (p) => p.blunders_per_game,
    digits: 1,
    noise: 0.2,
    lessIsBetter: true,
  },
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
export function comparePeriods({ recent, previous }: Periods): Comparison[] | null {
  if (recent.analysed < FEWEST || previous.analysed < FEWEST) return null;
  return METRICS.flatMap((metric) => {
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

/** "Sí: mejoras en precisión y errores graves. Tu ELO ha subido de 1040 a 1102." */
export function periodVerdict(rows: Comparison[], { recent, previous }: Periods): string {
  const names = (verdict: Comparison["verdict"]) => rows.filter((r) => r.verdict === verdict).map((r) => r.name);
  const better = LIST.format(names("better"));
  const worse = LIST.format(names("worse"));
  const play =
    better && worse
      ? `En parte: mejoras en ${better}, pero empeoras en ${worse}.`
      : better
        ? `Sí: mejoras en ${better}.`
        : worse
          ? `Ahora mismo no: empeoras en ${worse}.`
          : "Juegas prácticamente igual que antes.";
  return [play, ratingVerdict(recent.rating, previous.rating, Boolean(better) && !worse)].filter(Boolean).join(" ");
}

const RATING_NOISE = 10;

function ratingVerdict(now: number | null, before: number | null, better: boolean): string {
  if (now === null || before === null) return "";
  const change = now - before;
  if (Math.abs(change) >= RATING_NOISE) return `Tu ELO ha ${change > 0 ? "subido" : "bajado"} de ${before} a ${now}.`;
  return better ? `El ELO aún no lo nota: ${now} ahora, ${before} entonces.` : `Tu ELO sigue igual: ${now}.`;
}

const games = (count: number) => `${formatNumber(count, 0)} ${count === 1 ? "partida" : "partidas"}`;
const month = (day: string, year: boolean) =>
  new Date(`${day}T12:00:00`).toLocaleDateString("es-ES", { month: "long", ...(year && { year: "numeric" }) });

/** Which games each column counts. */
export function periodsCaption(periods: Periods): string {
  const { recent, previous, adjacent, previous_since: since, previous_until: until } = periods;
  const now = `${games(recent.record.games)}, frente a`;
  if (adjacent) return `${now} ${games(previous.record.games)} de los 3 meses anteriores.`;
  const sameYear = since.slice(0, 4) === until.slice(0, 4);
  return `${now} ${games(previous.record.games)} de ${month(since, !sameYear)} a ${month(until, true)}, la última época en que jugabas.`;
}
