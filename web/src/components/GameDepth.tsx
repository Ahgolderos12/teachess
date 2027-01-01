import { type MouseEvent, useState } from "react";
import { Link } from "react-router-dom";

import { formatClock, formatThinking } from "../clock";
import { bookExitText, formatAcpl, formatNumber, openingName, PHASE_LABELS, winPct } from "../format";
import type { AsyncState } from "../hooks";
import type { GameDetail, GameInsights, GameMove, SideTime, TacticSeen } from "../types";
import { RecordBar } from "./RecordBar";
import { Loading } from "./common";
import { GameStory } from "./GameHeader";
import { SHARED } from "../local/shared";
import { LessonText } from "./Lesson";
import { MaterialBlock } from "./MaterialBlock";
import { MiniBoard } from "./MiniBoard";
import { Moves } from "./Moves";
import { CrownIcon } from "./TeacherIcon";
import { openingPath } from "./OpeningChip";

/** The figures for going over the game slowly, under the board. */
export function GameDepth({
  game,
  insights,
  onSelect,
}: {
  game: GameDetail;
  insights: AsyncState<GameInsights | null>;
  onSelect: (ply: number) => void;
}) {
  const { data, error } = insights;
  if (error) return <p className="muted">No se han podido calcular las estadísticas: {error}</p>;
  if (!data) return <Loading label="Calculando las estadísticas…" />;
  return (
    <section className="depth">
      <h2>La partida a fondo</h2>
      {game.lesson && !SHARED && (
        <div className="lesson-card">
          <h3>
            <CrownIcon /> La lección de esta partida
          </h3>
          <LessonText lesson={game.lesson} color={game.user_color} />
          {game.lesson.ply && (
            <button type="button" className="outside-link" onClick={() => onSelect(game.lesson!.ply!)}>
              Ver la jugada
            </button>
          )}
        </div>
      )}
      <GameStory game={game} onSelect={onSelect} />
      <div className="depth-grid">
        <div className="depth-pair">
          <OpeningBlock game={game} opening={data.opening} />
          <MaterialBlock game={game} onSelect={onSelect} />
        </div>
        <PhasesBlock game={game} phases={data.phases} />
        <TimeBlock game={game} time={data.time} onSelect={onSelect} />
        <TacticsBlock game={game} tactics={data.tactics} onSelect={onSelect} />
      </div>
    </section>
  );
}

function OpeningBlock({ game, opening }: { game: GameDetail; opening: GameInsights["opening"] }) {
  const { family, line, record } = opening;
  const last = line.at(-1);
  return (
    <section className="depth-block">
      <h3>Apertura</h3>
      <div className="depth-opening">
        {last && <MiniBoard fen={last.fen} lastMove={last.uci} orientation={game.user_color} />}
        <div>
          <strong className="depth-lead">{openingName(game.opening)}</strong>
          {record.games > 0 && (
            <>
              <p>
                <strong className="depth-figure">{winPct(record)} %</strong> de victorias con{" "}
                {game.user_color === "white" ? "blancas" : "negras"}, en {record.games}{" "}
                {record.games === 1 ? "partida" : "partidas"}
              </p>
              <RecordBar record={record} />
            </>
          )}
          {family && !SHARED && <Link className="outside-link" to={openingPath(family, game.user_color)}>Ver en Aperturas</Link>}
        </div>
      </div>
      {game.book?.exit_ply && (
        <p className="muted">
          <Moves text={bookExitText(game.book)} color={game.moves[game.book.exit_ply - 1]?.color} />
        </p>
      )}
    </section>
  );
}

function PhasesBlock({ game, phases }: { game: GameDetail; phases: GameInsights["phases"] }) {
  const bar = (value: number | null, rival: boolean) => (
    <span className="phase-bar">
      <span className={rival ? "side-rival" : "side-own"} style={{ width: `${value ?? 0}%` }} />
      {value === null ? (
        <span className="muted small">pocas jugadas</span>
      ) : (
        <span>{formatNumber(value, 0)}</span>
      )}
    </span>
  );
  return (
    <section className="depth-block">
      <h3>Precisión en cada fase</h3>
      <table className="phase-table">
        <thead className="sr-only">
          <tr>
            <th scope="col">Fase</th>
            <th scope="col">Tu precisión y la de tu rival</th>
            <th scope="col">Tus errores</th>
          </tr>
        </thead>
        <tbody>
          {phases.map((p) => (
            <tr key={p.phase}>
              <th scope="row">
                {PHASE_LABELS[p.phase]}
                <span className="muted small">
                  {p.moves} {p.moves === 1 ? "jugada" : "jugadas"}
                </span>
              </th>
              <td>
                {bar(p.accuracy, false)}
                {bar(p.opponent_accuracy, true)}
              </td>
              <td className={p.serious_errors ? "error-text" : "muted"}>
                {p.serious_errors === 0
                  ? "sin errores graves"
                  : `${p.serious_errors} ${p.serious_errors === 1 ? "error grave" : "errores graves"}`}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="muted small">
        Pérdida media por jugada: {formatAcpl(game.summary?.acpl)} centésimas de peón.
      </p>
    </section>
  );
}

function SideLegend({ rival }: { rival: string }) {
  return (
    <p className="side-legend small">
      <span>
        <span className="side-key side-own" /> Tú
      </span>
      <span>
        <span className="side-key side-rival" /> {rival}
      </span>
    </p>
  );
}

function TimeBlock({
  game,
  time,
  onSelect,
}: {
  game: GameDetail;
  time: GameInsights["time"];
  onSelect: (ply: number) => void;
}) {
  if (!time) {
    return (
      <section className="depth-block">
        <h3>Tiempo</h3>
        <p className="muted">Esta partida no guarda los relojes.</p>
      </section>
    );
  }
  const { you, opponent, hasty_errors: hasty, time_trouble_ply: trouble } = time;
  const move = (ply: number) => <MoveLink move={game.moves[ply - 1]!} onSelect={onSelect} />;
  const row = (label: string, value: (side: SideTime) => string) => (
    <tr>
      <th scope="row">{label}</th>
      <td>{value(you)}</td>
      <td>{opponent ? value(opponent) : "—"}</td>
    </tr>
  );
  return (
    <section className="depth-block">
      <h3>Tiempo</h3>
      <SideLegend rival={game.opponent} />
      <ClockChart game={game} base={time.base_seconds} onSelect={onSelect} />
      <table className="time-table">
        <thead>
          <tr>
            <th>
              <span className="sr-only">Dato</span>
            </th>
            <th scope="col">Tú</th>
            <th scope="col">Rival</th>
          </tr>
        </thead>
        <tbody>
          {row("Media por jugada", (s) => formatThinking(s.avg_seconds))}
          {row("Jugada más larga", (s) => formatThinking(s.longest.seconds))}
          {row("Reloj al acabar", (s) => formatClock(s.left_seconds))}
        </tbody>
      </table>
      <p>
        Tu jugada más pensada fue {move(you.longest.ply)}.{" "}
        {hasty.length > 0 && (
          <>
            Fallaste en {time.quick_seconds} s o menos, con tiempo de sobra, en{" "}
            {hasty.map((ply, i) => (
              <span key={ply}>
                {i > 0 && ", "}
                {move(ply)}
              </span>
            ))}
            .{" "}
          </>
        )}
        {trouble !== null && <>Desde {move(trouble)} jugaste con menos del 10 % del reloj.</>}
      </p>
    </section>
  );
}

/** What was left on both clocks after each move, with the exact times under the pointer. */
function ClockChart({
  game,
  base,
  onSelect,
}: {
  game: GameDetail;
  base: number;
  onSelect: (ply: number) => void;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const plies = Math.max(1, game.moves.length);
  const timed = (own: boolean) => game.moves.filter((m) => m.by_user === own && m.clock_seconds !== null);
  const top = Math.max(base, ...game.moves.map((m) => m.clock_seconds ?? 0));
  const x = (ply: number) => (ply / plies) * 1000;
  const y = (seconds: number) => 100 - (seconds / top) * 100;
  const path = (moves: GameMove[]) =>
    `M0 ${y(base)}${moves.map((m) => `L${x(m.ply).toFixed(1)} ${y(m.clock_seconds!).toFixed(1)}`).join("")}`;
  const at = (event: MouseEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    return Math.min(plies, Math.max(1, Math.round(((event.clientX - rect.left) / rect.width) * plies)));
  };
  const left = (own: boolean) =>
    formatClock(timed(own).filter((m) => m.ply <= (hover ?? 0)).at(-1)?.clock_seconds ?? base);
  const pointed = hover === null ? undefined : game.moves[hover - 1];
  return (
    <div
      className="clock-chart"
      onMouseMove={(e) => setHover(at(e))}
      onMouseLeave={() => setHover(null)}
      onClick={(e) => onSelect(at(e))}
    >
      <svg viewBox="0 0 1000 100" preserveAspectRatio="none" role="img" aria-label="Tiempo restante de cada jugador">
        <path className="clock-line-rival" d={path(timed(false))} vectorEffect="non-scaling-stroke" />
        <path className="clock-line-own" d={path(timed(true))} vectorEffect="non-scaling-stroke" />
        {hover !== null && (
          <path className="win-chart-cursor" d={`M${x(hover)} 0V100`} vectorEffect="non-scaling-stroke" />
        )}
      </svg>
      <span className="clock-chart-top">{formatClock(top)}</span>
      {pointed && (
        <span className={`chart-tip ${x(hover!) > 500 ? "chart-tip-left" : ""}`} style={{ left: `${x(hover!) / 10}%` }}>
          <Moves text={`${pointed.label}${pointed.san}`} /> · tú {left(true)} · rival {left(false)}
        </span>
      )}
    </div>
  );
}

type Outcome = "taken" | "lost" | "punished" | "spared" | "missed" | "last";

const CROSS = "M4.5 4.5l7 7M11.5 4.5l-7 7";

/** What came of a chance: its words, whether it went well for the player, and its icon (16×16). */
const OUTCOMES: Record<Outcome, { label: string; tone: "good" | "bad" | "luck" | "plain"; icon: string }> = {
  taken: { label: "Aprovechada", tone: "good", icon: "M3.5 8.5l3 3 6-7" },
  lost: { label: "Se te escapó", tone: "bad", icon: CROSS },
  missed: { label: "Estaba ahí", tone: "bad", icon: CROSS },
  punished: { label: "Te lo castigó", tone: "bad", icon: "M8 3v6M8 12.6v.1" },
  spared: { label: "No lo vio", tone: "luck", icon: "M2.5 6.5c3 4 8 4 11 0M5 9l-1 2M8 9.6V12M11 9l1 2" },
  last: { label: "Última jugada", tone: "plain", icon: "M4 8h8" },
};

function OutcomeTag({ outcome }: { outcome: Outcome }) {
  const { label, tone, icon } = OUTCOMES[outcome];
  return (
    <span className={`outcome-tag outcome-${tone}`}>
      <svg viewBox="0 0 16 16" aria-hidden="true">
        <path d={icon} />
      </svg>
      {label}
    </span>
  );
}

function TacticsBlock({
  game,
  tactics,
  onSelect,
}: {
  game: GameDetail;
  tactics: TacticSeen[];
  onSelect: (ply: number) => void;
}) {
  const taken = (t: TacticSeen) => t.kind === "allowed" && t.punished === true;
  const chances = tactics.filter((t) => !t.by_user && t.kind === "allowed");
  const groups: [string, TacticSeen[], (t: TacticSeen) => Outcome][] = [
    [
      "Lo que te permitió tu rival",
      chances,
      (t) => (taken(t) ? "taken" : t.punished === false ? "lost" : "last"),
    ],
    [
      "Lo que permitiste tú",
      tactics.filter((t) => t.by_user && t.kind === "allowed"),
      (t) => (taken(t) ? "punished" : t.punished === false ? "spared" : "last"),
    ],
    ["Lo que dejaste pasar", tactics.filter((t) => t.by_user && t.kind === "missed"), () => "missed"],
  ];
  const shown = groups.filter(([, items]) => items.length > 0);
  return (
    <section className="depth-block">
      <h3>Táctica</h3>
      {chances.length > 0 && (
        <p>
          <strong className="depth-figure">
            {chances.filter(taken).length} de {chances.length}
          </strong>{" "}
          {chances.length === 1 ? "ocasión aprovechada" : "ocasiones aprovechadas"}
        </p>
      )}
      {shown.length === 0 && <p className="muted">Ningún error de táctica por ninguno de los dos lados.</p>}
      {shown.map(([title, items, outcome]) => (
        <div key={title}>
          <h4>{title}</h4>
          <ul className="tactic-list">
            {items.map((t) => {
              const move = game.moves[t.ply - 1]!;
              return (
                <li key={t.ply}>
                  <button type="button" onClick={() => onSelect(t.ply)} title={move.analysis?.explanation?.text}>
                    <strong>{t.theme}</strong>
                    <Moves text={`${move.label}${move.san}`} />
                    <OutcomeTag outcome={outcome(t)} />
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </section>
  );
}

function MoveLink({ move, onSelect }: { move: GameMove; onSelect: (ply: number) => void }) {
  return (
    <button type="button" className="move-link" onClick={() => onSelect(move.ply)}>
      <Moves text={`${move.label}${move.san}`} />
    </button>
  );
}
