import { useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";

import { api } from "../api";
import { Alert, Loading } from "../components/common";
import { MiniBoard } from "../components/MiniBoard";
import { Moves } from "../components/Moves";
import { OpeningReplay } from "../components/OpeningChip";
import { OpeningTreeView } from "../components/OpeningTreeView";
import { RecentGames } from "../components/RecentGames";
import { RecordBar } from "../components/RecordBar";
import { COLOR_LABELS, formatNumber, lineText, openingName, TIME_CLASS_LABELS, winPct } from "../format";
import { useAsync } from "../hooks";
import {
  addRecords,
  bestOpening,
  OPENING_SORTS,
  type OpeningGroup,
  type OpeningSort,
  openingToWorkOn,
  periodStart,
  repertoire,
  searchOpenings,
  SHOWN,
} from "../openings";
import { sectionKey } from "../sections";
import { useStatus } from "../status";
import { useSyncFinished } from "../sync";
import type { Color, PlayerOpening, ResultRecord } from "../types";

const START = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
const SIDES: Record<Color, string> = { white: "Con blancas", black: "Con negras" };
const PERIODS = { "": "Siempre", "12": "Último año", "3": "Últimos 3 meses" };

const pick = <K extends string>(options: Record<K, unknown>, value: string | null, fallback: K): K =>
  value !== null && Object.hasOwn(options, value) ? (value as K) : fallback;
const rowId = (o: PlayerOpening) => `${o.opening}-${o.color}`;
const gamesPath = (o: PlayerOpening) =>
  `/games?${new URLSearchParams({ q: `${openingName(o.opening)} ${COLOR_LABELS[o.color].toLowerCase()}` })}`;
const treePath = (o: PlayerOpening) =>
  `/openings?${new URLSearchParams({ view: "tree", side: o.color, line: o.line.map((m) => m.san).join(" ") })}`;
const gamesText = (games: number) => `${games} ${games === 1 ? "partida" : "partidas"}`;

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
  const linked = params.get("opening") && `${params.get("opening")}-${params.get("color")}`;
  // In a narrow window only one colour fits.
  const side = pick(SIDES, params.get("side") ?? params.get("color"), "white");
  const period = pick(PERIODS, params.get("period"), "");
  const speed = params.get("time_class") ?? "";
  const asTree = params.get("view") === "tree";
  const sort = pick(OPENING_SORTS, params.get("sort"), "games");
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
  const pickSide = (color: Color) =>
    setParams(
      (current) => {
        const next = new URLSearchParams(current);
        next.set("side", color);
        next.delete("line"); // each colour has its own tree
        return next;
      },
      { replace: true },
    );
  const [search, setSearch] = useState("");
  const [open, setOpen] = useState<string | null>(linked);
  useEffect(() => setOpen(linked), [linked]);

  const chosenGames = new URLSearchParams();
  if (speed) chosenGames.set("time_class", speed);
  if (period) chosenGames.set("since", periodStart(Number(period)));
  const query = chosenGames.toString();
  const list = useAsync(() => api.openings(user, query), [], sectionKey("openings", user) + (query && `?${query}`));
  useSyncFinished(list.reload);

  if (list.error) return <Alert kind="error">{list.error}</Alert>;
  if (!list.data) return <Loading label="Cargando tus aperturas…" />;
  const all = list.data.openings;
  const speeds = list.data.time_classes;
  const shown = searchOpenings(all, search);
  const sides = (
    <div className={asTree ? "opening-periods" : "opening-periods opening-side-picker"} role="group" aria-label="Con qué color">
      {(Object.keys(SIDES) as Color[]).map((color) => (
        <button key={color} type="button" aria-pressed={color === side} onClick={() => pickSide(color)}>
          <span className={`side side-${color}`} aria-hidden="true" />
          {SIDES[color]}
        </button>
      ))}
    </div>
  );
  return (
    <section className="openings">
      <header className="page-header opening-header">
        <h1>Aperturas</h1>
        <div className="opening-periods" role="group" aria-label="Cómo verlas">
          <button type="button" aria-pressed={!asTree} onClick={() => set("view", "")}>
            Lista
          </button>
          <button type="button" aria-pressed={asTree} onClick={() => set("view", "tree")}>
            Árbol
          </button>
        </div>
      </header>
      {!asTree && <Highlights openings={all} />}
      <div className="list-tools opening-tools">
        <div className="opening-periods" role="group" aria-label="De qué partidas">
          {(["", "12", "3"] as const).map((key) => (
            <button key={key} type="button" aria-pressed={key === period} onClick={() => set("period", key)}>
              {PERIODS[key]}
            </button>
          ))}
        </div>
        {speeds.length > 1 && (
          <select value={speed} onChange={(e) => set("time_class", e.target.value)} aria-label="Ritmo">
            <option value="">Todos los ritmos</option>
            {speeds.map((s) => (
              <option key={s} value={s}>
                {TIME_CLASS_LABELS[s] ?? s}
              </option>
            ))}
          </select>
        )}
        {!asTree && (
          <>
            <select
              value={sort}
              onChange={(e) => set("sort", e.target.value === "games" ? "" : e.target.value)}
              aria-label="Ordenar"
            >
              {(Object.entries(OPENING_SORTS) as [OpeningSort, string][]).map(([key, label]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </select>
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar apertura"
              aria-label="Buscar apertura"
            />
          </>
        )}
      </div>
      {!asTree && sides}
      {asTree && <OpeningTreeView key={`${side}?${query}`} user={user} color={side} query={query} sides={sides} />}
      {!asTree && shown.length === 0 && (
        <p className="muted">{search ? "Ninguna apertura tuya se llama así." : "No hay partidas con estos filtros."}</p>
      )}
      {!asTree && shown.length > 0 && (
        <div className="opening-sides">
          {(Object.keys(SIDES) as Color[]).map((color) => (
            <Side
              key={color}
              color={color}
              groups={repertoire(shown, color, sort)}
              picked={color === side}
              searching={search.trim() !== ""}
              open={open}
              linked={linked}
              onToggle={(id) => setOpen(open === id ? null : id)}
            />
          ))}
        </div>
      )}
    </section>
  );
}

/** What to work on and what already goes well, among the openings in use. */
function Highlights({ openings }: { openings: PlayerOpening[] }) {
  const work = openingToWorkOn(openings);
  const best = bestOpening(openings);
  if (!work && !best) return null;
  return (
    <div className={work && best ? "opening-highlights" : "opening-highlights opening-highlights-single"}>
      {work && (
        <Link to={`${gamesPath(work)}&show=losses`} className="opening-highlight">
          <MiniBoard fen={work.line.at(-1)?.fen ?? START} lastMove={work.line.at(-1)?.uci} orientation={work.color} />
          <span className="opening-highlight-text">
            <span className="story-label">Para trabajar</span>
            <strong>{openingName(work.opening)}</strong>
            <span className="opening-highlight-why">
              {SIDES[work.color]} has perdido {work.losses} de {work.games}.{" "}
              {work.decided_early > 0 &&
                `${work.decided_early === 1 ? "Una se torció" : `${work.decided_early} se torcieron`} por un error tuyo antes de la jugada 16.`}
            </span>
            <span className="story-go">Ver esas derrotas</span>
          </span>
        </Link>
      )}
      {best && (
        <Link to={gamesPath(best)} className="opening-highlight opening-highlight-best">
          <MiniBoard fen={best.line.at(-1)?.fen ?? START} lastMove={best.line.at(-1)?.uci} orientation={best.color} />
          <span className="opening-highlight-text">
            <span className="story-label">La que mejor te va</span>
            <strong>{openingName(best.opening)}</strong>
            <span className="opening-highlight-why">
              {SIDES[best.color]} ganas el {winPct(best)}&nbsp;% de {gamesText(best.games)}.
            </span>
            <span className="story-go">Ver esas partidas</span>
          </span>
        </Link>
      )}
    </div>
  );
}

interface RowState {
  open: string | null;
  linked: string | null;
  onToggle: (id: string) => void;
}

function Side({
  color,
  groups,
  picked,
  searching,
  ...state
}: { color: Color; groups: OpeningGroup[]; picked: boolean; searching: boolean } & RowState) {
  const total = addRecords(groups.map((g) => g.record));
  return (
    <section className={picked ? "opening-side" : "opening-side opening-side-other"} aria-label={SIDES[color]}>
      <header className="opening-side-head">
        <h2>
          <span className={`side side-${color}`} aria-hidden="true" />
          {SIDES[color]}
        </h2>
        {total.games > 0 && <Share record={total} lead="Ganas el " />}
      </header>
      {groups.length === 0 && <p className="muted">Ninguna.</p>}
      {groups.map((group) => (
        <Group key={group.title} group={group} searching={searching} {...state} />
      ))}
    </section>
  );
}

function Share({ record, lead }: { record: ResultRecord; lead?: string }) {
  return (
    <span className="opening-share">
      {lead}
      <strong>{winPct(record)}&nbsp;%</strong> de {gamesText(record.games)}
    </span>
  );
}

function Group({ group, searching, ...state }: { group: OpeningGroup; searching: boolean } & RowState) {
  const [all, setAll] = useState(false);
  const { openings } = group;
  const hidden = openings.length - SHOWN;
  // A single one behind the button would take as much room as the button.
  const whole = all || searching || hidden <= 1 || openings.slice(SHOWN).some((o) => rowId(o) === state.linked);
  return (
    <section className="opening-group">
      <header>
        <h3>{group.title}</h3>
        <Share record={group.record} />
      </header>
      <ul className="opening-rows">
        {(whole ? openings : openings.slice(0, SHOWN)).map((o) => (
          <OpeningRow
            key={rowId(o)}
            opening={o}
            open={state.open === rowId(o)}
            linked={state.linked === rowId(o)}
            onToggle={() => state.onToggle(rowId(o))}
          />
        ))}
      </ul>
      {!whole && (
        <button type="button" className="opening-more" onClick={() => setAll(true)}>
          Ver {hidden} más
        </button>
      )}
    </section>
  );
}

function OpeningRow({
  opening: o,
  open,
  linked,
  onToggle,
}: {
  opening: PlayerOpening;
  open: boolean;
  linked: boolean;
  onToggle: () => void;
}) {
  const row = useRef<HTMLLIElement>(null);
  useEffect(() => {
    if (linked) row.current?.scrollIntoView({ block: "center" });
  }, [linked]);
  const last = o.line.at(-1);
  return (
    <li ref={row} className={open ? "opening-row opening-row-open" : "opening-row"}>
      <button type="button" aria-expanded={open} onClick={onToggle}>
        <MiniBoard fen={last?.fen ?? START} lastMove={last?.uci} orientation={o.color} />
        <span className="opening-row-name">
          <strong>{openingName(o.opening)}</strong>
          <span className="result-bar" aria-hidden="true">
            {(
              [
                ["win", o.wins],
                ["draw", o.draws],
                ["loss", o.losses],
              ] as const
            ).map(
              ([kind, count]) =>
                count > 0 && <span key={kind} className={`result-seg seg-${kind}`} style={{ flexGrow: count }} />,
            )}
          </span>
        </span>
        <span className="opening-row-figure">
          <strong>{winPct(o)}&nbsp;%</strong>
          <span>{gamesText(o.games)}</span>
        </span>
        <svg viewBox="0 0 16 10" className="opening-row-arrow" aria-hidden="true">
          <path d="M2 2l6 6 6-6" />
        </svg>
      </button>
      {open && <OpeningDetail opening={o} />}
    </li>
  );
}

function OpeningDetail({ opening: o }: { opening: PlayerOpening }) {
  return (
    <div className="opening-detail">
      <OpeningReplay line={o.line} color={o.color} />
      <div className="opening-detail-text">
        {o.line.length > 0 && <Moves text={lineText(START, o.line.map((m) => m.san))} />}
        <RecordBar record={o} />
        {(o.accuracy !== null || o.decided_early > 0) && (
          <p>
            {o.accuracy !== null && (
              <>
                Tu precisión media es <strong>{formatNumber(o.accuracy, 0)}</strong>.{" "}
              </>
            )}
            {o.decided_early > 0 &&
              `${gamesText(o.decided_early)} ${o.decided_early === 1 ? "se torció" : "se torcieron"} por un error tuyo antes de la jugada 16.`}
          </p>
        )}
        {o.line.length > 0 && (
          <Link to={treePath(o)} className="opening-all-games">
            Qué juegas desde aquí
          </Link>
        )}
        <Link to={gamesPath(o)} className="opening-all-games">
          Ver {o.games === 1 ? "la partida" : `las ${o.games} partidas`}
        </Link>
      </div>
      <RecentGames games={o.recent} />
    </div>
  );
}
