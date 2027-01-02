import type { PlayerStats, ResultRecord } from "./types";

type Form = PlayerStats["form"];

export interface WhenRow {
  name: string;
  games: number;
  score: number | null; // share of the points
  enough: boolean;
  worst: boolean; // clearly the lowest
}

export interface WhenView {
  key: string;
  label: string;
  rows: WhenRow[];
  verdict: string;
  advice: string;
}

const ENOUGH = 20; // fewer games say nothing
const CLEAR = 2; // how many standard errors apart two groups have to be
const MUCH = 20; // points

interface Group {
  name: string; // next to its bar
  where: string; // inside the sentence
  record: ResultRecord | undefined;
}

const HOURS: Record<number, [name: string, where: string, choose: string]> = {
  0: ["Madrugada", "de madrugada", "la madrugada"],
  6: ["Mañana", "por la mañana", "la mañana"],
  12: ["Tarde", "por la tarde", "la tarde"],
  18: ["Noche", "por la noche", "la noche"],
};

/** When the player does better, one question at a time, each with its conclusion in words. */
export function whenViews(form: Form): WhenView[] {
  const hours = form.by_time_of_day.map((row) => ({
    name: HOURS[row.value ?? 0]![0],
    where: HOURS[row.value ?? 0]![1],
    record: row,
  }));
  const row = (rows: Form["by_rating_diff"], key: string) => rows.find((r) => r.key === key);
  const views: [key: string, label: string, groups: Group[]][] = [
    ["hour", "Hora", hours],
    [
      "color",
      "Color",
      [
        { name: "Blancas", where: "con blancas", record: form.by_color.white },
        { name: "Negras", where: "con negras", record: form.by_color.black },
      ],
    ],
    [
      "session",
      "Partidas seguidas",
      [
        { name: "La primera", where: "en la primera partida", record: row(form.by_session_place, "1") },
        { name: "La segunda", where: "en la segunda partida seguida", record: row(form.by_session_place, "2") },
        { name: "La tercera", where: "en la tercera partida seguida", record: row(form.by_session_place, "3") },
        { name: "Cuarta o más", where: "a partir de la cuarta seguida", record: row(form.by_session_place, "4") },
      ],
    ],
    [
      "rival",
      "Rival",
      [
        { name: "Más flojo", where: "contra rivales más flojos", record: row(form.by_rating_diff, "weaker") },
        { name: "Parecido", where: "contra rivales de tu nivel", record: row(form.by_rating_diff, "similar") },
        { name: "Más fuerte", where: "contra rivales más fuertes", record: row(form.by_rating_diff, "stronger") },
      ],
    ],
  ];
  return views.map(([key, label, groups]) => view(key, label, groups)).filter((v) => v.rows.length > 1);
}

function view(key: string, label: string, groups: Group[]): WhenView {
  const played = groups.filter((g): g is Group & { record: ResultRecord } => Boolean(g.record?.games));
  const enough = played.filter((g) => g.record.games >= ENOUGH).sort((a, b) => points(b.record) - points(a.record));
  const best = enough[0];
  const worst = enough[enough.length - 1];
  const gap = best && worst ? points(best.record) - points(worst.record) : 0;
  const clear = best !== undefined && worst !== undefined && best !== worst && isClear(best.record, worst.record);
  let verdict = "Te va parecido en todos los casos.";
  let advice = "La diferencia es pequeña para las partidas que hay.";
  if (enough.length < 2) {
    verdict = "Aún no hay partidas suficientes para decirlo.";
    advice = `Hacen falta al menos ${ENOUGH} partidas en dos de los casos.`;
  } else if (clear) {
    verdict = `Te va ${gap >= MUCH ? "mucho mejor" : "mejor"} ${best.where} que ${worst.where}.`;
    advice = `Consigues el ${Math.round(points(best.record))}\u00a0% de los puntos frente al ${Math.round(points(worst.record))}\u00a0%.`;
    const time = Object.values(HOURS).find(([name]) => name === best.name);
    if (key === "hour" && time) advice += ` Para las partidas que más te importan, elige ${time[2]}.`;
  }
  const rows = played.map((g) => ({
    name: g.name,
    games: g.record.games,
    score: g.record.score_pct,
    enough: g.record.games >= ENOUGH,
    worst: clear && g === worst,
  }));
  return { key, label, rows, verdict, advice };
}

const points = ({ points: won, games }: ResultRecord) => (100 * won) / games;

/** Whether the difference is larger than what luck gives with so few games. */
function isClear(a: ResultRecord, b: ResultRecord): boolean {
  const share = (a.points + b.points) / (a.games + b.games);
  const error = 100 * Math.sqrt(share * (1 - share) * (1 / a.games + 1 / b.games));
  return points(a) - points(b) > CLEAR * error;
}
