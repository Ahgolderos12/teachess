import { formatDate, formatShortDate, formatTimeControl, openingName, timeClassOf } from "../format";
import type { GameDetail, GameRow, TimeClass } from "../types";

const SPEEDS: Record<TimeClass, string> = { bullet: "Bala", blitz: "Blitz", rapid: "Rápida", daily: "Diaria" };
const RESULTS = { win: "Victoria", loss: "Derrota", draw: "Tablas", unknown: "Sin acabar" };
const ICONS = {
  opening: "M8 4C6.6 3 4.5 2.7 2 2.7v9.6c2.5 0 4.6.3 6 1.3 1.4-1 3.5-1.3 6-1.3V2.7C11.5 2.7 9.4 3 8 4zM8 4v9.6",
  date: "M2.5 3.5h11v10h-11zM2.5 6.7h11M5.5 1.8v3M10.5 1.8v3",
  bullet: "M2 5.5h6.5a4 2.5 0 0 1 0 5H2zM5 5.5v5",
  blitz: "M9 1.5L3.5 9H8l-1 5.5L12.5 7H8z",
  rapid: "M8 3.5a5.2 5.2 0 1 0 .01 0zM8 6v2.9l1.9 1.2M6.3 1.5h3.4",
  daily: "M8 5a3 3 0 1 0 .01 0zM8 1v1.5M8 13.5V15M1 8h1.5M13.5 8H15M3 3l1.1 1.1M11.9 11.9L13 13M13 3l-1.1 1.1M4.1 11.9L3 13",
};

function Icon({ name }: { name: keyof typeof ICONS }) {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true">
      <path d={ICONS[name]} />
    </svg>
  );
}

/** The clock of a time class, as the chess sites draw it. */
export function SpeedIcon({ speed }: { speed: TimeClass }) {
  return (
    <span className={`speed-icon speed-icon-${speed}`} title={SPEEDS[speed]}>
      <Icon name={speed} />
      <span className="sr-only">{SPEEDS[speed]}</span>
    </span>
  );
}

/** Opening, speed and date of a game in a list, each with its own look. `full`: also the colour and whether it was rated. */
export function GameFacts({ game, full = false }: { game: GameRow; full?: boolean }) {
  const opening = openingName(game.opening);
  return (
    <span className={full ? "facts" : "facts facts-columns"}>
      <span className="fact-opening" title={`Apertura: ${opening}`}>
        <Icon name="opening" />
        <span>{opening}</span>
      </span>
      <Speed game={game} />
      <PlayedOn game={game} />
      {full && <Side game={game} />}
      {full && game.rated === false && (
        <span
          className="fact-plain"
          title={game.counted ? "No cambió tu ELO" : "No cambió tu ELO ni cuenta en tus estadísticas"}
        >
          No evaluada
        </span>
      )}
    </span>
  );
}

/** The same facts at the top of a game, whose opening is beside them. */
export function GameHeaderFacts({ game }: { game: GameDetail }) {
  return (
    <span className="facts facts-header">
      <span className={`outcome outcome-${game.user_result}`}>{RESULTS[game.user_result]}</span>
      <Speed game={game} />
      <PlayedOn game={game} />
      <Side game={game} />
    </span>
  );
}

type Facts = Pick<GameRow, "time_control" | "played_at" | "user_color">;

function Speed({ game }: { game: Facts }) {
  const speed = timeClassOf(game.time_control);
  if (!speed) return null;
  return (
    <span className={`fact-speed fact-speed-${speed}`} title="Ritmo de la partida">
      <Icon name={speed} />
      {SPEEDS[speed]}
      {speed !== "daily" && ` ${formatTimeControl(game.time_control)}`}
    </span>
  );
}

function PlayedOn({ game }: { game: Facts }) {
  if (!game.played_at) return null;
  return (
    <span className="fact-plain" title={`Fecha: ${formatDate(game.played_at)}`}>
      <Icon name="date" />
      {formatShortDate(game.played_at, new Date())}
    </span>
  );
}

function Side({ game }: { game: Facts }) {
  return (
    <span className="fact-plain" title="Color con el que jugaste">
      <span className={`side side-${game.user_color}`} aria-hidden="true" />
      {game.user_color === "white" ? "Blancas" : "Negras"}
    </span>
  );
}
