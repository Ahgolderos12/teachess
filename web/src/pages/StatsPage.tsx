import { useState } from "react";
import { Link, Navigate, useNavigate, useParams, useSearchParams } from "react-router-dom";

import { api } from "../api";
import { BADGES } from "../badges";
import { BadgedBoard } from "../components/BadgedBoard";
import { BarList } from "../components/charts";
import { Alert, Loading } from "../components/common";
import { CompareView } from "../components/CompareView";
import { FilterBar } from "../components/FilterBar";
import { Improving } from "../components/Improving";
import { MoveBadge } from "../components/MoveBadge";
import { Moves } from "../components/Moves";
import { SortableTable } from "../components/SortableTable";
import { WhenPanel } from "../components/WhenPanel";
import {
  COMPARE_PRESETS,
  describeFilter,
  filterQuery,
  isEmptyFilter,
  patchFilter,
  readFilter,
  type StatsFilter,
  writeFilter,
} from "../filters";
import { formatNumber, PHASE_LABELS, PHASES, TERMINATION_LABELS, TIME_CLASS_LABELS } from "../format";
import { useAsync } from "../hooks";
import { type Example, findingCost, findingExamples, examplePath, findingText } from "../progress";
import { mainStats, sectionKey } from "../sections";
import { useStatus } from "../status";
import { useSyncFinished } from "../sync";
import type { Finding, NotableBadge, Outcome, PlayerStats } from "../types";

/** Called by a chart row to filter the page by it (clicking the active row clears it). */
type OnFilter = (patch: Partial<StatsFilter>) => void;

interface SectionProps {
  stats: PlayerStats;
  filter: StatsFilter;
  onFilter: OnFilter;
}

export function StatsPage() {
  const { user } = useParams();
  const { status } = useStatus();
  const navigate = useNavigate();

  if (!user) {
    if (!status) return <Loading />;
    const first = status.users[0];
    if (!first) {
      return (
        <section className="empty">
          <h1>Progreso</h1>
          <p>
            Todavía no hay partidas. <Link to="/import">Importa algunas</Link> para ver tus
            estadísticas.
          </p>
        </section>
      );
    }
    return <Navigate to={`/stats/${encodeURIComponent(first)}`} replace />;
  }

  return (
    <section>
      {status && status.users.length > 1 && (
        <div className="page-header">
          <label className="field-inline">
            Jugador
            <select
              value={user}
              onChange={(e) =>
                navigate(`/stats/${encodeURIComponent(e.target.value)}${window.location.search}`)
              }
            >
              {status.users.map((u) => (
                <option key={u} value={u}>
                  {u}
                </option>
              ))}
            </select>
          </label>
        </div>
      )}
      <StatsBody user={user} />
    </section>
  );
}

function groupLabel(filter: StatsFilter): string {
  const chips = describeFilter(filter);
  return chips.length ? chips.map((c) => c.label).join(", ") : "todas las partidas";
}

const SPEEDS = ["rapid", "blitz", "bullet", "daily"];
const ALL = "all"; // in the address: every game, chosen on purpose

function StatsBody({ user }: { user: string }) {
  const [params, setParams] = useSearchParams();
  const filter = readFilter(params);
  const filterB = readFilter(params, "b_");
  const comparing = params.get("compare") === "1";
  const query = filterQuery(filter);
  const queryB = filterQuery(filterB);
  // Without a choice, the time class most played: years of games of every speed say little.
  const main = !query && !comparing && !params.has(ALL);
  const stats = useAsync(
    () => (main ? mainStats(user) : api.stats(user, query)),
    [],
    main ? sectionKey("progress", user) : `stats:${user}${query && `?${query}`}`,
  );
  const statsB = useAsync(
    () => (comparing ? api.stats(user, queryB) : Promise.resolve(null)),
    [user, queryB, comparing],
  );
  const onlySpeed = !comparing && filterQuery({ ...filter, time_class: undefined }) === "";
  const [tools, setTools] = useState(() => comparing || !onlySpeed);
  useSyncFinished(() => {
    stats.reload();
    statsB.reload();
  });

  if (stats.error) return <Alert kind="error">{stats.error}</Alert>;
  if (!stats.data) return <Loading />;
  const s = stats.data;
  const options = s.options;
  const shown: StatsFilter = main ? { time_class: s.filter.time_class as string | undefined } : filter;

  const setFilter = (next: StatsFilter, prefix = "") => {
    const address = writeFilter(params, next, prefix);
    if (!prefix) {
      if (isEmptyFilter(next)) address.set(ALL, "1");
      else address.delete(ALL);
    }
    setParams(address);
  };
  const onFilter: OnFilter = (patch) => setFilter(patchFilter(shown, patch));
  const setCompare = (on: boolean, a?: StatsFilter, b?: StatsFilter) => {
    let next = new URLSearchParams(params);
    if (on) {
      next.set("compare", "1");
      if (a) next = writeFilter(next, a);
      if (b) next = writeFilter(next, b, "b_");
    } else {
      next.delete("compare");
      next = writeFilter(next, {}, "b_");
    }
    setParams(next);
  };

  return (
    <div className="progress-page">
      <header className="progress-head">
        <h1>{comparing ? "Comparar dos grupos" : onlySpeed ? "Progreso" : `Progreso: ${groupLabel(filter)}`}</h1>
        <div className="choices" role="group" aria-label="Ritmo">
          {SPEEDS.filter((speed) => options.time_classes.includes(speed)).map((speed) => (
            <button
              key={speed}
              type="button"
              className="choice"
              aria-pressed={onlySpeed && shown.time_class === speed}
              onClick={() => setParams(writeFilter(new URLSearchParams(), { time_class: speed }))}
            >
              {TIME_CLASS_LABELS[speed]}
            </button>
          ))}
          <button
            type="button"
            className="choice choice-plain"
            aria-expanded={tools}
            onClick={() => {
              if (tools && comparing) setCompare(false);
              setTools(!tools);
            }}
          >
            {tools ? "Ocultar filtros" : "Filtrar y comparar"}
          </button>
          {stats.loading && <span className="spinner spinner-small" aria-label="Actualizando" />}
        </div>
      </header>
      {tools && (
        <div>
          <div className="compare-toolbar">
            <button
              type="button"
              className={`button button-small ${comparing ? "" : "button-secondary"}`}
              onClick={() => setCompare(!comparing)}
              aria-pressed={comparing}
            >
              {comparing ? "Dejar de comparar" : "Comparar dos grupos"}
            </button>
            <span className="muted small">Comparaciones rápidas:</span>
            {COMPARE_PRESETS.map(([label, a, b]) => (
              <button key={label} type="button" className="chip" onClick={() => setCompare(true, a, b)}>
                {label}
              </button>
            ))}
          </div>
          <div className={comparing ? "grid-2" : ""}>
            <FilterBar
              filter={shown}
              options={options}
              onChange={(next) => setFilter(next)}
              title={comparing ? "Grupo A" : undefined}
              matching={s.summary.record.games}
            />
            {comparing && (
              <FilterBar
                filter={filterB}
                options={options}
                onChange={(next) => setFilter(next, "b_")}
                title="Grupo B"
                matching={statsB.data?.summary.record.games}
              />
            )}
          </div>
        </div>
      )}
      {comparing && statsB.data && (
        <CompareView a={s} b={statsB.data} labelA={groupLabel(filter)} labelB={groupLabel(filterB)} />
      )}
      {comparing && statsB.error && <Alert kind="error">{statsB.error}</Alert>}
      {s.summary.record.games === 0 ? (
        <Alert kind="info">Ninguna partida cumple estos filtros.</Alert>
      ) : (
        !comparing && (
          <>
            {s.games_pending > 0 && (
              <Alert kind="info">
                {s.games_pending === 1 ? "1 partida sin analizar" : `${s.games_pending} partidas sin analizar`}: sus
                errores aún no cuentan.
              </Alert>
            )}
            {/* Filters such as the colour leave gaps between the months; a time class does not. */}
            <Improving key={`${user}?${filterQuery(shown)}`} stats={s} compare={onlySpeed} />
            <Findings diagnosis={s.diagnosis} />
            <WhenPanel form={s.form} speed={shown.time_class} />
            <More stats={s} filter={shown} onFilter={onFilter} />
          </>
        )
      )}
    </div>
  );
}

/** The patterns found, from the most to the least costly. */
function Findings({ diagnosis }: { diagnosis: PlayerStats["diagnosis"] }) {
  const { findings, window } = diagnosis;
  const examples = findingExamples(findings);
  if (!findings.length) return null;
  return (
    <section>
      <header className="progress-section-head">
        <div>
          <h2>Qué te conviene entrenar</h2>
          <p>Lo que más puntos te ha costado en tus últimas {window.games} partidas.</p>
        </div>
        <Link to="/today" className="button button-gold">
          Practicar tus errores
        </Link>
      </header>
      <div className="findings">
        {findings.map((finding, i) => (
          <FindingCard key={finding.kind} finding={finding} example={examples[i] ?? null} diagnosis={diagnosis} />
        ))}
      </div>
    </section>
  );
}

const ABOUT_OPENINGS = ["early_losses", "weak_openings"];

function FindingCard({
  finding,
  example,
  diagnosis,
}: {
  finding: Finding;
  example: Example | null;
  diagnosis: PlayerStats["diagnosis"];
}) {
  return (
    <article className="finding">
      <div className={example ? "finding-top" : undefined}>
        {example && (
          <Link to={examplePath(example)} aria-label={`Ver la jugada contra ${example.opponent}`}>
            <BadgedBoard fen={example.fen} orientation={example.color} move={example.uci} badge={example.badge} />
          </Link>
        )}
        <div>
          <p className="finding-cost">{findingCost(finding)}</p>
          <h3>{finding.title}</h3>
        </div>
      </div>
      <p>{findingText(finding.summary)}</p>
      {finding.kind === "weak_phase" && <PhaseBars phases={diagnosis.by_phase} />}
      {example && (
        <p className="muted small">
          <Moves text={example.move} /> contra {example.opponent}: del {example.before} al {example.after}&nbsp;%
        </p>
      )}
      {ABOUT_OPENINGS.includes(finding.kind) && <Link to="/openings">Ver tus aperturas</Link>}
    </article>
  );
}

function PhaseBars({ phases }: { phases: PlayerStats["diagnosis"]["by_phase"] }) {
  const rates = PHASES.map((phase) => phases[phase].serious_per_100 ?? 0);
  const top = Math.max(...rates);
  return (
    <div className="phase-rates">
      <span className="muted small">Errores graves cada 100 jugadas</span>
      {PHASES.map((phase, i) => (
        <div key={phase}>
          <span>{PHASE_LABELS[phase]}</span>
          <span className="rate-track">
            <span
              className={rates[i] === top ? "rate-worst" : undefined}
              style={{ width: `${top ? (100 * rates[i]!) / top : 0}%` }}
            />
          </span>
          <strong>{formatNumber(phases[phase].serious_per_100)}</strong>
        </div>
      ))}
    </div>
  );
}

/** What is nice to know but does not say what to train: closed until asked for. */
function More({ stats, filter, onFilter }: SectionProps) {
  const [open, setOpen] = useState(false);
  return (
    <section className="progress-more">
      <button
        type="button"
        className="button button-secondary"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        {open ? "Ver menos" : "Ver más: cómo terminan e insignias"}
      </button>
      {open && (
        <>
          <Terminations form={stats.form} />
          <MonthlyBadges stats={stats} filter={filter} onFilter={onFilter} />
        </>
      )}
    </section>
  );
}

const OUTCOME_HEADINGS: Record<Outcome, [one: string, many: string]> = {
  win: ["victoria", "victorias"],
  draw: ["tablas", "tablas"],
  loss: ["derrota", "derrotas"],
};

function Terminations({ form }: { form: PlayerStats["form"] }) {
  return (
    <section>
      <h2 className="progress-title">Cómo terminan tus últimas {form.games} partidas</h2>
      <div className="terminations">
        {(["win", "loss", "draw"] as const).map((outcome) => {
          const rows = Object.entries(form.terminations[outcome]);
          const total = rows.reduce((sum, [, games]) => sum + games, 0);
          if (!total) return null;
          return (
            <div key={outcome}>
              <h3>
                {total} {OUTCOME_HEADINGS[outcome][total === 1 ? 0 : 1]}
              </h3>
              <BarList
                className={`seg-${outcome}`}
                format={(v) => formatNumber(v, 0)}
                rows={rows.map(([key, value]) => ({ key: TERMINATION_LABELS[key] ?? key, value }))}
              />
            </div>
          );
        })}
      </div>
    </section>
  );
}

function monthEnd(month: string): string {
  const [year, m] = month.split("-").map(Number);
  const last = new Date(year!, m!, 0).getDate();
  return `${month}-${String(last).padStart(2, "0")}`;
}

const monthName = (month: string) =>
  new Date(`${month}-01T00:00:00`).toLocaleDateString("es-ES", { month: "long", year: "numeric" });

/** A row that filters the page by its month; clicking it again clears the filter. */
function monthRow(month: string, filter: StatsFilter, onFilter: OnFilter) {
  const range = { since: `${month}-01`, until: monthEnd(month) };
  const chosen = filter.since === range.since && filter.until === range.until;
  return {
    className: `clickable ${chosen ? "row-selected" : ""}`,
    title: "Filtrar por este mes",
    onClick: () => onFilter(chosen ? { since: undefined, until: undefined } : range),
  };
}

const MONTHLY_BADGES: NotableBadge[] = ["brilliant", "great", "miss", "mistake", "blunder"];
const RECENT_MONTHS = 6;
const perGame = (average: number) => formatNumber(average, average < 0.1 ? 2 : 1); // one in 30 games is not 0

/** How many notable moves the player made each month. Months differ in games, so the average goes below. */
function MonthlyBadges({ stats, filter, onFilter }: SectionProps) {
  const [all, setAll] = useState(false);
  const months = stats.monthly.filter((m) => m.badge_games > 0).reverse();
  if (!months.length) return null;
  return (
    <section>
      <h2 className="progress-title">Tus insignias de cada mes</h2>
      <ul className="badge-legend muted">
        {MONTHLY_BADGES.map((badge) => (
          <li key={badge} title={BADGES[badge].meaning}>
            <MoveBadge badge={badge} /> {BADGES[badge].label}
          </li>
        ))}
      </ul>
      <div className="monthly-badges">
        <SortableTable
          rows={all ? months : months.slice(0, RECENT_MONTHS)}
          rowKey={(m) => m.month}
          rowProps={(m) => monthRow(m.month, filter, onFilter)}
          columns={[
            {
              label: "Mes",
              value: (m) => m.month,
              cell: (m) => (
                <>
                  {monthName(m.month)}
                  <small>
                    {m.badge_games} {m.badge_games === 1 ? "partida" : "partidas"}
                  </small>
                </>
              ),
            },
            ...MONTHLY_BADGES.map((badge) => ({
              label: BADGES[badge].label,
              icon: <MoveBadge badge={badge} size={22} />,
              title: `${BADGES[badge].label}: se ordena por la media por partida`,
              value: (m: PlayerStats["monthly"][number]) => m.badges[badge] / m.badge_games,
              cell: (m: PlayerStats["monthly"][number]) => (
                <>
                  <strong>{m.badges[badge]}</strong>
                  <small>{perGame(m.badges[badge] / m.badge_games)}</small>
                </>
              ),
            })),
          ]}
        />
      </div>
      <p className="muted small">
        Arriba, cuántas hiciste en tus partidas analizadas; debajo, la media por partida.
      </p>
      {months.length > RECENT_MONTHS && (
        <button type="button" className="button button-small button-secondary" onClick={() => setAll(!all)}>
          {all ? "Ver solo los últimos meses" : `Ver los ${months.length} meses`}
        </button>
      )}
    </section>
  );
}
