import { useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";

import { api } from "../api";
import { Alert, Loading } from "../components/common";
import { MiniBoard } from "../components/MiniBoard";
import { Moves } from "../components/Moves";
import { OpeningReplay } from "../components/OpeningChip";
import { RecordBar } from "../components/RecordBar";
import { type Column, SortableTable } from "../components/SortableTable";
import { COLOR_LABELS, formatDate, formatNumber, lineText, openingName, TIME_CLASS_LABELS, winPct } from "../format";
import { useAsync } from "../hooks";
import {
  groupOpenings,
  GROUPINGS,
  OPENING_SORTS,
  type OpeningGroup,
  openingToWorkOn,
  searchOpenings,
} from "../openings";
import { sectionKey } from "../sections";
import { sortRows } from "../sorting";
import { useStatus } from "../status";
import { useSyncFinished } from "../sync";
import type { PlayerOpening } from "../types";

const START = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
const OUTCOMES = { win: "Victoria", draw: "Tablas", loss: "Derrota" };
const COUNTS = { win: "wins", draw: "draws", loss: "losses" } as const;
const LETTERS = { win: "V", draw: "T", loss: "D" };
const COLORS = { "": "Todas", white: "Con blancas", black: "Con negras" };
const PERIODS = { "": "Todas", "20": "Últimas 20", "50": "Últimas 50", "100": "Últimas 100" };

const pick = <K extends string>(options: Record<K, unknown>, value: string | null, fallback: K): K =>
  value !== null && Object.hasOwn(options, value) ? (value as K) : fallback;
const cardId = (o: PlayerOpening) => `${o.opening}-${o.color}`;
const gamesPath = (o: PlayerOpening) => `/games?${new URLSearchParams({ q: `${openingName(o.opening)} ${COLOR_LABELS[o.color].toLowerCase()}` })}`;

/** Every opening the player has used: how it starts and how it goes for them. */
export function OpeningsPage() {
  const { status } = useStatus();
  const [params] = useSearchParams();
  const user = params.get("user") ?? status?.users[0];
  if (!status) return <Loading label="Cargando tus aperturas…" />;
  if (user) return <PlayerOpenings key={user} user={user} />;
  return (
    <section className="openings">
      <h1>Aperturas</h1>
      <p>Aquí saldrán las aperturas de tus partidas.</p>
      <Link to="/import" className="button">
        Importar partidas
      </Link>
    </section>
  );
}

function PlayerOpenings({ user }: { user: string }) {
  const [params, setParams] = useSearchParams();
  const color = pick(COLORS, params.get("side"), "");
  const last = pick(PERIODS, params.get("last"), "");
  const speed = params.get("time_class") ?? "";
  const grouping = pick(GROUPINGS, params.get("group"), "start");
  const sort = pick(OPENING_SORTS, params.get("sort"), "games");
  const asTable = params.get("view") === "table";
  const set = (key: string, value: string) =>
    setParams(
      (current) => {
        const next = new URLSearchParams(current);
        if (value) next.set(key, value);
        else next.delete(key);
        return next;
      },
      { replace: true },
    );
  const [search, setSearch] = useState("");

  const chosenGames = new URLSearchParams();
  if (speed) chosenGames.set("time_class", speed);
  if (last) chosenGames.set("last", last);
  const query = chosenGames.toString();
  const list = useAsync(() => api.openings(user, query), [], sectionKey("openings", user) + (query && `?${query}`));
  useSyncFinished(list.reload);

  if (list.error) return <Alert kind="error">{list.error}</Alert>;
  if (!list.data) return <Loading label="Cargando tus aperturas…" />;
  const all = list.data.openings;
  const speeds = list.data.time_classes;
  const chosen = params.get("opening") && `${params.get("opening")}-${params.get("color")}`;
  const shown = searchOpenings(
    all.filter((o) => !color || o.color === color),
    search,
  );
  const { value, first } = OPENING_SORTS[sort];
  const groups = groupOpenings(sortRows(shown, value, first), grouping);
  return (
    <section className="openings">
      <header className="page-header">
        <h1>Aperturas</h1>
      </header>
      {all.length > 0 && <Repertoire openings={all} onSide={(side) => set("side", side)} />}
      <div className="choices game-filters" role="group" aria-label="Con qué color">
        {Object.entries(COLORS).map(([key, label]) => (
          <button key={key} type="button" className="choice" aria-pressed={key === color} onClick={() => set("side", key)}>
            {label}{" "}
            <span className="choice-count">{all.filter((o) => !key || o.color === key).length}</span>
          </button>
        ))}
      </div>
      <div className="list-tools opening-tools">
        <input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Buscar apertura"
          aria-label="Buscar apertura"
        />
        {speeds.length > 1 && (
          <Choose
            label="Ritmo"
            value={speed}
            options={{ "": "Todos", ...Object.fromEntries(speeds.map((s) => [s, TIME_CLASS_LABELS[s] ?? s])) }}
            onChange={(v) => set("time_class", v)}
          />
        )}
        <Choose label="Partidas" value={last} options={PERIODS} onChange={(v) => set("last", v)} />
        {!asTable && (
          <>
            <Choose
              label="Agrupar por"
              value={grouping}
              options={GROUPINGS}
              onChange={(v) => set("group", v === "start" ? "" : v)}
            />
            <Choose
              label="Ordenar por"
              value={sort}
              options={mapValues(OPENING_SORTS, (s) => s.label)}
              onChange={(v) => set("sort", v === "games" ? "" : v)}
            />
          </>
        )}
        <button type="button" className="button button-secondary" onClick={() => set("view", asTable ? "" : "table")}>
          {asTable ? "Ver tarjetas" : "Ver tabla"}
        </button>
      </div>
      {shown.length === 0 && <p className="muted">No hay aperturas con estos filtros.</p>}
      {asTable && shown.length > 0 ? (
        <div className="openings-table">
          <SortableTable rows={shown} rowKey={cardId} columns={COLUMNS} />
        </div>
      ) : (
        groups.map((group) => <Group key={group.key} group={group} chosen={chosen} />)
      )}
    </section>
  );
}

function Choose<K extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: K;
  options: Record<K, string>;
  onChange: (value: K) => void;
}) {
  return (
    <label className="opening-choose">
      <span>{label}</span>
      <select value={value} onChange={(e) => onChange(e.target.value as K)}>
        {/* Object.keys would move the numbers before "". */}
        {(Object.entries(options) as [K, string][])
          .sort(([a], [b]) => Number(b === "") - Number(a === ""))
          .map(([key, text]) => (
            <option key={key} value={key}>
              {text}
            </option>
          ))}
      </select>
    </label>
  );
}

const mapValues = <K extends string, A, B>(record: Record<K, A>, to: (value: A) => B) =>
  Object.fromEntries(Object.entries<A>(record).map(([key, value]) => [key, to(value)])) as Record<K, B>;

/** The opening to work on and, next to it, how each first move goes. */
function Repertoire({ openings, onSide }: { openings: PlayerOpening[]; onSide: (side: string) => void }) {
  const work = openingToWorkOn(openings);
  const starts = groupOpenings(openings, "start");
  const most = Math.max(...starts.map((s) => s.record.games));
  return (
    <div className={work ? "games-form" : "games-form games-form-single"}>
      {work && (
        <Link to={`${gamesPath(work)}&show=losses`} className="featured-game">
          <MiniBoard fen={work.line.at(-1)?.fen ?? START} lastMove={work.line.at(-1)?.uci} orientation={work.color} />
          <span className="featured-game-text">
            <span className="story-label">Para trabajar</span>
            <strong>{openingName(work.opening)}</strong>
            <span className="featured-game-why">
              {COLORS[work.color]} has perdido {work.losses} de {work.games}.{" "}
              {work.decided_early > 0 &&
                `${work.decided_early === 1 ? "Una se torció" : `${work.decided_early} se torcieron`} por un error tuyo antes de la jugada 16.`}
            </span>
            <span className="story-go">Ver esas derrotas</span>
          </span>
        </Link>
      )}
      <section className="form-chart" aria-label="Tu repertorio">
        <h2>Tu repertorio</h2>
        <ul className="repertoire">
          {starts.map((start) => (
            <li key={start.key}>
              <button type="button" onClick={() => onSide(start.openings[0]!.color)}>
                <span className="repertoire-name">{start.title}</span>
                <span className="repertoire-bar result-bar" style={{ width: `${(100 * start.record.games) / most}%` }}>
                  {(["win", "draw", "loss"] as const).map((kind) => {
                    const count = start.record[COUNTS[kind]];
                    return count > 0 && <span key={kind} className={`result-seg seg-${kind}`} style={{ flexGrow: count }} />;
                  })}
                </span>
                <span className="repertoire-figure">
                  <strong>{winPct(start.record)} %</strong> de {start.record.games}
                </span>
              </button>
            </li>
          ))}
        </ul>
        <p className="form-caption">Porcentaje de partidas que ganas según la primera jugada.</p>
      </section>
    </div>
  );
}

function Group({ group, chosen }: { group: OpeningGroup; chosen: string | null }) {
  return (
    <section className="game-group">
      {group.title && (
        <header>
          <h2>{group.title}</h2>
          {group.openings.length > 1 && <RecordBar record={group.record} />}
        </header>
      )}
      <div className="opening-cards">
        {group.openings.map((o) => (
          <OpeningCard key={cardId(o)} opening={o} chosen={chosen === cardId(o)} />
        ))}
      </div>
    </section>
  );
}

function OpeningCard({ opening: o, chosen }: { opening: PlayerOpening; chosen: boolean }) {
  const [playing, setPlaying] = useState(false);
  const card = useRef<HTMLElement>(null);
  useEffect(() => {
    if (chosen) card.current?.scrollIntoView({ block: "center" });
  }, [chosen]);
  const last = o.line.at(-1);
  return (
    <article ref={card} className={chosen ? "opening-card opening-card-chosen" : "opening-card"}>
      <div onPointerEnter={() => setPlaying(true)} onPointerLeave={() => setPlaying(false)}>
        {playing && o.line.length > 0 ? (
          <OpeningReplay line={o.line} color={o.color} />
        ) : (
          <MiniBoard fen={last?.fen ?? START} lastMove={last?.uci} orientation={o.color} />
        )}
      </div>
      <div className="opening-card-text">
        <h3>
          <Link to={gamesPath(o)} title="Ver las partidas con esta apertura">
            {openingName(o.opening)}
          </Link>
        </h3>
        {o.line.length > 0 && (
          <p className="muted">
            <Moves text={lineText(START, o.line.map((m) => m.san))} />
          </p>
        )}
        <dl className="opening-figures">
          <div>
            <dt>Ganas</dt>
            <dd>{winPct(o)} %</dd>
          </div>
          <div>
            <dt>Precisión</dt>
            <dd>{formatNumber(o.accuracy, 0)}</dd>
          </div>
        </dl>
        <RecordBar record={o} />
      </div>
      <ul className="opening-games" aria-label="Últimas partidas, de la más antigua a la más reciente">
        <li className="muted small" aria-hidden="true">
          Últimas
        </li>
        {[...o.recent].reverse().map((g) => (
          <li key={g.game_id}>
            <Link
              to={`/games/${g.game_id}`}
              className={`last-${g.outcome}`}
              title={`${OUTCOMES[g.outcome]} contra ${g.opponent}, ${formatDate(g.played_at)}`}
              aria-label={`${OUTCOMES[g.outcome]} contra ${g.opponent}, ${formatDate(g.played_at)}`}
            >
              {LETTERS[g.outcome]}
            </Link>
          </li>
        ))}
      </ul>
    </article>
  );
}

const COLUMNS: Column<PlayerOpening>[] = [
  {
    label: "Apertura",
    first: "asc",
    value: (o) => openingName(o.opening),
    cell: (o) => <Link to={gamesPath(o)}>{openingName(o.opening)}</Link>,
  },
  { label: "Color", first: "asc", value: (o) => COLOR_LABELS[o.color] },
  { label: "Partidas", value: (o) => o.games },
  { label: "Ganas", value: winPct, cell: (o) => `${winPct(o)} %` },
  { label: "Victorias", value: (o) => o.wins },
  { label: "Tablas", value: (o) => o.draws },
  { label: "Derrotas", value: (o) => o.losses },
  { label: "Precisión", value: (o) => o.accuracy, cell: (o) => formatNumber(o.accuracy, 0) },
  {
    label: "Decididas pronto",
    title: "Partidas que no ganaste por un error antes de la jugada 16",
    value: (o) => o.decided_early,
  },
];
