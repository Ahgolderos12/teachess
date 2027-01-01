import { useState } from "react";
import { Link, Navigate, useNavigate, useParams, useSearchParams } from "react-router-dom";

import { api } from "../api";
import { BADGES } from "../badges";
import { BarList, LabelBars, LineChart, ResultBar, ResultLegend, StatTile } from "../components/charts";
import { BadgedBoard } from "../components/BadgedBoard";
import { Alert, ErrorCountBadges, Loading, ResultBadge } from "../components/common";
import { CompareView } from "../components/CompareView";
import { FilterBar } from "../components/FilterBar";
import { MoveBadge } from "../components/MoveBadge";
import { Moves } from "../components/Moves";
import { SortableTable } from "../components/SortableTable";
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
import {
  CLASS_PLURALS,
  COLOR_LABELS,
  ERROR_CLASSES,
  formatDate,
  formatNumber,
  formatTimeControl,
  movingAverage,
  openingName,
  PHASE_LABELS,
  PHASES,
  TERMINATION_LABELS,
  TIME_CLASS_LABELS,
} from "../format";
import { useAsync } from "../hooks";
import { type Change, type Example, findingExamples, findingText, recentChange } from "../progress";
import { useSection } from "../sections";
import { useStatus } from "../status";
import { useSyncFinished } from "../sync";
import type { ErrorCounts, Finding, NotableBadge, Outcome, PlayerStats } from "../types";

/** Called by a chart row to filter the page by it (clicking the active row clears it). */
type OnFilter = (patch: Partial<StatsFilter>) => void;

interface SectionProps {
  stats: PlayerStats;
  filter: StatsFilter;
  onFilter: OnFilter;
}

const OUTCOME_HEADINGS: Record<Outcome, string> = {
  win: "Victorias",
  draw: "Tablas",
  loss: "Derrotas",
};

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

function StatsBody({ user }: { user: string }) {
  const [params, setParams] = useSearchParams();
  const filter = readFilter(params);
  const filterB = readFilter(params, "b_");
  const comparing = params.get("compare") === "1";
  const query = filterQuery(filter);
  const queryB = filterQuery(filterB);
  const stats = useAsync(() => api.stats(user, query), [], `stats:${user}${query && `?${query}`}`);
  const statsB = useAsync(
    () => (comparing ? api.stats(user, queryB) : Promise.resolve(null)),
    [user, queryB, comparing],
  );
  const diagnosis = useSection("diagnosis", user);
  const [tools, setTools] = useState(() => comparing || (!isEmptyFilter(filter) && !isPreset(filter)));
  useSyncFinished(() => {
    stats.reload();
    statsB.reload();
    diagnosis.reload();
  });

  const setFilter = (next: StatsFilter, prefix = "") =>
    setParams(writeFilter(params, next, prefix), { replace: false });
  const onFilter: OnFilter = (patch) => setFilter(patchFilter(filter, patch));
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

  if (stats.error) return <Alert kind="error">{stats.error}</Alert>;
  if (!stats.data) return <Loading />;
  const s = stats.data;
  const options = s.options;
  const empty = s.summary.record.games === 0;

  const everything = isEmptyFilter(filter) && !comparing;
  const findings = (everything && diagnosis.data?.findings) || []; // they look at the latest games, unfiltered
  const examples = findingExamples(findings);

  return (
    <div className="progress-page">
      {findings[0] ? (
        <Hero finding={findings[0]} example={examples[0] ?? null} />
      ) : (
        <h1>{everything ? "Tu progreso" : comparing ? "Comparar dos grupos" : `Tu progreso: ${groupLabel(filter)}`}</h1>
      )}
      <div className="choices" role="group" aria-label="Qué partidas contar">
        {PRESETS.filter(([, preset]) => !preset.time_class || options.time_classes.includes(preset.time_class)).map(
          ([label, preset]) => (
            <button
              key={label}
              type="button"
              className="choice"
              aria-pressed={!comparing && filterQuery(preset) === query}
              onClick={() => setParams(writeFilter(new URLSearchParams(), preset))}
            >
              {label}
            </button>
          ),
        )}
        <button
          type="button"
          className="choice choice-plain"
          aria-expanded={tools}
          onClick={() => {
            if (tools && comparing) setCompare(false);
            setTools(!tools);
          }}
        >
          {tools ? "Ocultar filtros" : "Más filtros y comparar"}
        </button>
        {stats.loading && <span className="spinner spinner-small" aria-label="Actualizando" />}
      </div>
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
              filter={filter}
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
      {comparing && <h2 className="section-title">Detalle del grupo A</h2>}
      {empty ? (
        <Alert kind="info">Ninguna partida cumple estos filtros.</Alert>
      ) : (
        <>
          {s.games_pending > 0 && (
            <Alert kind="info">
              {s.games_pending} partida(s) sin analizar: cuentan en resultados y aperturas, pero
              no en errores, tiempo ni conversión.
            </Alert>
          )}
          <Figures stats={s} />
          {findings.length > 1 && <OtherFindings findings={findings.slice(1)} examples={examples.slice(1)} />}
          <Evolution stats={s} />
          <Highlights stats={s} onFilter={onFilter} />
          <MonthlyBadges stats={s} filter={filter} onFilter={onFilter} />
          <details className="all-data">
            <summary>Ver todos los datos</summary>
            <Summary stats={s} />
            <Results stats={s} filter={filter} onFilter={onFilter} />
            <Errors stats={s} />
            <Time stats={s} />
            <Openings stats={s} filter={filter} onFilter={onFilter} />
            <Monthly stats={s} filter={filter} onFilter={onFilter} />
            <GamesList stats={s} />
            <WorstGames stats={s} />
          </details>
        </>
      )}
    </div>
  );
}

const PRESETS: [label: string, filter: StatsFilter][] = [
  ["Todas", {}],
  ["Últimas 20", { last: 20 }],
  ["Rápidas", { time_class: "rapid" }],
  ["Blitz", { time_class: "blitz" }],
];

function isPreset(filter: StatsFilter): boolean {
  return PRESETS.some(([, preset]) => filterQuery(preset) === filterQuery(filter));
}

const examplePath = (example: Example) => `/games/${example.gameId}?ply=${example.ply}`;
const cost = ({ points_lost, games_affected }: Finding) =>
  `${formatNumber(points_lost)} ${points_lost === 1 ? "punto perdido" : "puntos perdidos"} en ${games_affected} ${games_affected === 1 ? "partida" : "partidas"}`;

function ExampleBoard({ example }: { example: Example }) {
  return <BadgedBoard fen={example.fen} orientation={example.color} move={example.uci} badge={example.badge} />;
}

function ExampleText({ example }: { example: Example }) {
  return (
    <>
      <Moves text={example.move} /> contra {example.opponent}: del {example.before} al {example.after}&nbsp;%
    </>
  );
}

/** The pattern that costs the player most, with the move that shows it best. */
function Hero({ finding, example }: { finding: Finding; example: Example | null }) {
  return (
    <section className="hero">
      <div>
        <p className="hero-label">Lo que más te cuesta</p>
        <h1>{finding.title}</h1>
        <p>{findingText(finding.summary)}</p>
        <p title="Una victoria vale un punto y unas tablas, medio">{cost(finding)}.</p>
        <Link to="/" className="button">
          Entrenar mis errores
        </Link>
      </div>
      {example && (
        <Link to={examplePath(example)} className="hero-example">
          <ExampleBoard example={example} />
          <span>
            <ExampleText example={example} />
          </span>
        </Link>
      )}
    </section>
  );
}

/** The other patterns found, from the most to the least costly. */
function OtherFindings({ findings, examples }: { findings: Finding[]; examples: (Example | null)[] }) {
  return (
    <section>
      <h2 className="progress-title">También te cuesta puntos</h2>
      <div className="findings">
        {findings.map((finding, i) => {
          const example = examples[i];
          return (
            <article key={finding.kind} className={example ? "finding" : "finding finding-plain"}>
              {example && <ExampleBoard example={example} />}
              <div>
                <h3>{example ? <Link to={examplePath(example)}>{finding.title}</Link> : finding.title}</h3>
                <p className="finding-cost">{cost(finding)}</p>
                <p>{findingText(finding.summary)}</p>
                {example && (
                  <p className="muted small">
                    <ExampleText example={example} />
                  </p>
                )}
              </div>
            </article>
          );
        })}
      </div>
    </section>
  );
}

interface Figure {
  label: string;
  value: string;
  note: string;
  change?: Change & {
    // Smaller differences than `noise` say nothing.
    noise: number;
    lessIsBetter?: boolean;
  };
}

function Figures({ stats }: { stats: PlayerStats }) {
  const { record, ratings, accuracy } = stats.summary;
  const { conversion, errors } = stats;
  const pct = (value: number | null) => (value === null ? "—" : `${formatNumber(value, 0)} %`);
  const recent = recentChange(stats.timeline);
  const window = recent && `últimas ${recent.games} partidas`;
  const serious = errors.per_game.blunder;
  const rating = ratings[0];
  const figures: Figure[] = [
    {
      label: "Precisión",
      value: formatNumber(recent ? recent.accuracy.now : accuracy),
      note: window ?? "de media",
      change: recent ? { ...recent.accuracy, noise: 1 } : undefined,
    },
    {
      label: "Errores graves por partida",
      value: formatNumber(recent ? recent.errors.now : serious),
      note: window ?? "de media",
      change: recent ? { ...recent.errors, noise: 0.2, lessIsBetter: true } : undefined,
    },
    {
      label: "Puntos que consigues",
      value: pct(record.score_pct),
      note: `en ${record.games} ${record.games === 1 ? "partida" : "partidas"}`,
    },
    { label: "Ventajas que acabas ganando", value: pct(conversion.conversion_pct), note: "de tus partidas ganadoras" },
    { label: "Partidas que salvas", value: pct(conversion.save_pct), note: "de las que tenías perdidas" },
  ];
  if (rating) {
    figures.unshift({
      label: `ELO en ${(TIME_CLASS_LABELS[rating.time_class] ?? rating.time_class).toLowerCase()}`,
      value: String(rating.latest),
      note: `máximo ${rating.peak}`,
    });
  }
  return (
    <dl className="figures">
      {figures.map(({ label, value, note, change }) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd className="figure-value">{value}</dd>
          <dd className="figure-note">
            {note}
            {change && <Difference {...change} />}
          </dd>
        </div>
      ))}
    </dl>
  );
}

/** Against the same number of games just before. The arrow says up or down; the colour, better or worse. */
function Difference({ now, before, noise, lessIsBetter = false }: NonNullable<Figure["change"]>) {
  const change = now - before;
  if (Math.abs(change) < noise) return <span className="figure-change">parecido a las anteriores</span>;
  const up = change > 0;
  return (
    <span className={`figure-change ${up !== lessIsBetter ? "rating-up" : "rating-down"}`}>
      <svg viewBox="0 0 10 8" width="10" height="8" aria-hidden="true">
        <path d={up ? "M5 0 10 8H0Z" : "M0 0H10L5 8Z"} fill="currentColor" />
      </svg>{" "}
      {formatNumber(Math.abs(change))} {up ? "más" : "menos"} que en las anteriores
    </span>
  );
}

const MIN_GAMES = 5; // fewer games say nothing about a habit
const MIN_MOVES = 50;
const TOP_OPENINGS = 5;

/** Marks the lowest (or highest) row in red, only among rows with enough data. */
function markWorst<T extends { key: string; value: number | null; enough: boolean }>(
  rows: T[],
  worst: "low" | "high",
): (T & { hot: boolean })[] {
  const values = rows.filter((r) => r.enough && r.value !== null).map((r) => r.value!);
  const target = worst === "low" ? Math.min(...values) : Math.max(...values);
  const differs = new Set(values).size > 1;
  return rows.map((r) => ({ ...r, hot: differs && r.enough && r.value === target }));
}

function Highlights({ stats, onFilter }: { stats: PlayerStats; onFilter: OnFilter }) {
  const pct = (value: number) => `${formatNumber(value)} %`;
  const hours = stats.results.by_time_of_day
    .filter((r) => r.games > 0)
    .map((r) => ({
      key: r.key,
      value: r.score_pct,
      enough: r.games >= MIN_GAMES,
      onSelect: () => onFilter({ day_block: r.value }),
    }));
  const thinking = stats.time.think_time
    .filter((r) => r.moves > 0)
    .map((r) => ({ key: r.key, value: r.serious_pct, enough: r.moves >= MIN_MOVES }));
  const openings = [...stats.openings]
    .sort((a, b) => b.games - a.games)
    .slice(0, TOP_OPENINGS)
    .map((o) => ({
      key: `${openingName(o.opening)}, ${COLOR_LABELS[o.color].toLowerCase()}`,
      value: o.score_pct,
      enough: o.games >= MIN_GAMES,
      onSelect: () => onFilter({ opening: o.opening, color: o.color }),
    }));
  const phases = PHASES.map((phase) => {
    const { moves, serious_per_100 } = stats.errors.by_phase[phase];
    return { key: PHASE_LABELS[phase], value: serious_per_100, enough: moves >= MIN_MOVES };
  });
  return (
    <div className="progress-panels">
      <section>
        <h2>Según la fase</h2>
        <p className="muted">Errores graves cada 100 jugadas</p>
        <LabelBars rows={markWorst(phases, "high")} />
      </section>
      <section>
        <h2>Según la hora</h2>
        <p className="muted">Puntos que consigues</p>
        <LabelBars rows={markWorst(hours, "low")} format={pct} max={100} />
      </section>
      {thinking.length > 0 && (
        <section>
          <h2>Según lo que piensas</h2>
          <p className="muted">Jugadas con error grave</p>
          <LabelBars rows={markWorst(thinking, "high")} format={pct} />
        </section>
      )}
      <section>
        <h2>Tus aperturas más jugadas</h2>
        <p className="muted">Puntos que consigues</p>
        <LabelBars rows={markWorst(openings, "low")} format={pct} max={100} />
      </section>
    </div>
  );
}

function Summary({ stats }: { stats: PlayerStats }) {
  const { summary } = stats;
  const r = summary.record;
  const streak = summary.streaks.current;
  return (
    <div className="stats">
      <StatTile value={String(r.games)} label="partidas" />
      <StatTile
        value={`${r.score_pct ?? "—"} %`}
        label={`de puntos · ${r.wins} V, ${r.draws} T, ${r.losses} D`}
      />
      <StatTile
        value={formatNumber(summary.accuracy)}
        label="precisión media"
        hint="Media de la precisión por jugada en las partidas analizadas, con una escala ajustada a la de Chess.com"
      />
      <StatTile
        value={formatNumber(summary.acpl, 0)}
        label="ACPL (pérdida media)"
        hint="Pérdida media por jugada en centipeones"
      />
      {summary.ratings.slice(0, 2).map((rating) => (
        <StatTile
          key={rating.time_class}
          value={String(rating.latest)}
          label={`ELO ${(TIME_CLASS_LABELS[rating.time_class] ?? rating.time_class).toLowerCase()} · ${rating.change >= 0 ? "+" : ""}${rating.change} · máx. ${rating.peak}`}
          tone={rating.change > 0 ? "good" : rating.change < 0 ? "bad" : undefined}
        />
      ))}
      {streak && (
        <StatTile
          value={String(streak.games)}
          label={`${streak.outcome === "win" ? "victorias" : streak.outcome === "loss" ? "derrotas" : "tablas"} seguidas (racha actual) · récord ${summary.streaks.longest_win} V`}
        />
      )}
    </div>
  );
}

function Evolution({ stats }: { stats: PlayerStats }) {
  const classes = stats.summary.ratings.map((r) => r.time_class);
  const [timeClass, setTimeClass] = useState(classes[0]);
  const rated = stats.timeline.filter((p) => p.time_class === timeClass && p.rating !== null);
  const analysed = stats.timeline.filter((p) => p.accuracy !== null);
  const accuracy = analysed.map((p) => p.accuracy);
  return (
    <div className="progress-panels progress-charts">
      <section>
        <div className="card-header">
          <h2>Evolución del ELO</h2>
          {classes.length > 1 && (
            <div className="tabs" role="tablist">
              {classes.map((tc) => (
                <button
                  key={tc}
                  type="button"
                  role="tab"
                  aria-selected={tc === timeClass}
                  className={`tab ${tc === timeClass ? "tab-active" : ""}`}
                  onClick={() => setTimeClass(tc)}
                >
                  {TIME_CLASS_LABELS[tc] ?? tc}
                </button>
              ))}
            </div>
          )}
        </div>
        <LineChart
          ariaLabel="ELO por partida"
          format={(v) => formatNumber(v, 0)}
          points={rated.map((p) => ({
            label: formatDate(p.played_at),
            value: p.rating,
            detail: formatTimeControl(p.time_control),
          }))}
        />
      </section>
      <section>
        <h2>Precisión por partida</h2>
        <LineChart
          ariaLabel="Precisión por partida, con media móvil de 10 partidas"
          points={analysed.map((p) => ({
            label: formatDate(p.played_at),
            value: p.accuracy,
            detail: `${p.blunders ?? 0} errores graves`,
          }))}
          smooth={movingAverage(accuracy, 10)}
        />
        <p className="muted small">Línea fina: cada partida. Línea gruesa: media de las 10 últimas.</p>
      </section>
    </div>
  );
}

/** Toggle: clicking the active value clears it. */
function toggle<K extends keyof StatsFilter>(filter: StatsFilter, key: K, value: StatsFilter[K]) {
  return { [key]: filter[key] === value ? undefined : value } as Partial<StatsFilter>;
}

function Results({ stats, filter, onFilter }: SectionProps) {
  const { results, terminations, duration, conversion } = stats;
  return (
    <>
      <div className="grid-2">
        <section className="card">
          <h2>Resultados</h2>
          <h3>Por color</h3>
          {(["white", "black"] as const).map((color) => (
            <ResultBar
              key={color}
              label={COLOR_LABELS[color]}
              record={results.by_color[color]}
              active={filter.color === color}
              onSelect={() => onFilter(toggle(filter, "color", color))}
            />
          ))}
          <h3>Por ritmo</h3>
          {results.by_time_class.map((row) => (
            <ResultBar
              key={row.key}
              label={TIME_CLASS_LABELS[row.key] ?? row.key}
              record={row}
              active={filter.time_class === row.key}
              onSelect={() => onFilter(toggle(filter, "time_class", row.key))}
            />
          ))}
          <h3>Por control de tiempo</h3>
          {results.by_time_control.map((row) => (
            <ResultBar
              key={row.key}
              label={formatTimeControl(row.key)}
              record={row}
              active={filter.time_control === row.key}
              onSelect={() => onFilter(toggle(filter, "time_control", row.key))}
            />
          ))}
          <ResultLegend />
        </section>
        <section className="card">
          <h2>Cuándo y contra quién</h2>
          <h3>Según el ELO del rival (antes de la partida)</h3>
          {results.by_rating_diff.map((row) => {
            const min = row.min_gap ?? undefined;
            const max = row.max_gap ?? undefined;
            const active = filter.min_gap === min && filter.max_gap === max && !isEmptyFilter({ min_gap: min, max_gap: max });
            return (
              <ResultBar
                key={row.key}
                label={row.key}
                record={row}
                active={active}
                onSelect={() =>
                  onFilter(active ? { min_gap: undefined, max_gap: undefined } : { min_gap: min, max_gap: max })
                }
              />
            );
          })}
          <p className="muted small">
            ELO de ambos antes de la partida (Chess.com guarda el de después; se estima).
          </p>
          <h3>Por momento del día</h3>
          {results.by_time_of_day.map((row) => (
            <ResultBar
              key={row.key}
              label={row.key}
              record={row}
              active={filter.day_block === row.value}
              onSelect={() => onFilter(toggle(filter, "day_block", row.value))}
            />
          ))}
          <h3>Por día de la semana</h3>
          {results.by_weekday.map((row) => (
            <ResultBar
              key={row.key}
              label={row.key}
              record={row}
              active={filter.weekday === row.value}
              onSelect={() => onFilter(toggle(filter, "weekday", row.value))}
            />
          ))}
        </section>
      </div>
      <div className="grid-2">
        <section className="card">
          <h2>Cómo terminan tus partidas</h2>
          {(["win", "loss", "draw"] as const).map((outcome) => {
            const rows = Object.entries(terminations[outcome]);
            if (!rows.length) return null;
            return (
              <div key={outcome}>
                <h3>
                  {OUTCOME_HEADINGS[outcome]}
                  <span className="muted small">
                    {" "}
                    · {formatNumber(duration[outcome], 0)} jugadas de media
                  </span>
                </h3>
                <BarList
                  className={`seg-${outcome}`}
                  format={(v) => formatNumber(v, 0)}
                  rows={rows.map(([key, value]) => ({
                    key: TERMINATION_LABELS[key] ?? key,
                    value,
                    active: filter.termination === key && filter.outcome === outcome,
                    onSelect: () =>
                      onFilter(
                        filter.termination === key && filter.outcome === outcome
                          ? { termination: undefined, outcome: undefined }
                          : { termination: key, outcome },
                      ),
                  }))}
                />
              </div>
            );
          })}
        </section>
        <section className="card">
          <h2>Ventajas y desventajas</h2>
          <div className="stats stats-inline">
            <StatTile
              value={`${formatNumber(conversion.conversion_pct, 0)} %`}
              label={`de partidas ganadoras convertidas (${conversion.converted} de ${conversion.winning_games})`}
              hint="Partidas en las que llegaste a ≥ 80 % de probabilidad de ganar durante dos jugadas seguidas"
            />
            <StatTile
              value={`${formatNumber(conversion.save_pct, 0)} %`}
              label={`de partidas perdidas salvadas (${conversion.saved} de ${conversion.losing_games})`}
              hint="Partidas en las que caíste a ≤ 20 % de probabilidad de ganar y no perdiste"
            />
          </div>
          <h3>¿Cuándo se decide la partida?</h3>
          <p className="muted small">
            Jugada del error decisivo (tras él ya no se recupera) en {stats.decisive_errors.with_decisive_error}{" "}
            de las {stats.decisive_errors.not_won} partidas no ganadas; de media en la jugada{" "}
            {formatNumber(stats.decisive_errors.avg_move_number, 0)}, pensando{" "}
            {formatNumber(stats.decisive_errors.avg_seconds_spent)} s.
          </p>
          <BarList
            className="seg-loss"
            format={(v) => formatNumber(v, 0)}
            rows={stats.decisive_errors.by_move_number.map((row) => ({
              key: `jugadas ${row.key}`,
              value: row.games,
            }))}
          />
        </section>
      </div>
    </>
  );
}

function Errors({ stats }: { stats: PlayerStats }) {
  const { errors } = stats;
  if (!errors.moves) return null;
  return (
    <section className="card">
      <h2>Errores</h2>
      <div className="stats stats-inline">
        {ERROR_CLASSES.map((cls) => (
          <div key={cls} className={`stat card stat-${cls}`}>
            <span className="stat-value">{errors.counts[cls]}</span>
            <span className="stat-label">
              {CLASS_PLURALS[cls].toLowerCase()} · {formatNumber(errors.per_game[cls], 2)} por
              partida
            </span>
          </div>
        ))}
        <StatTile
          value={String(errors.games_without_serious_errors)}
          label="partidas sin errores ni errores graves"
        />
      </div>
      <SortableTable
        rows={PHASES.map((phase) => ({ phase, ...errors.by_phase[phase] }))}
        rowKey={(row) => row.phase}
        columns={[
          {
            label: "Fase",
            value: (row) => PHASES.indexOf(row.phase),
            cell: (row) => PHASE_LABELS[row.phase],
            first: "asc",
          },
          { label: "Jugadas", value: (row) => row.moves },
          {
            label: "Errores graves / 100",
            title: "Errores y errores graves cada 100 jugadas",
            value: (row) => row.serious_per_100,
            cell: (row) => formatNumber(row.serious_per_100),
          },
          {
            label: "Pérdida media",
            title: "Caída media de probabilidad de victoria por jugada",
            value: (row) => row.avg_win_loss_pct,
            cell: (row) => (row.avg_win_loss_pct === null ? "—" : `${formatNumber(row.avg_win_loss_pct)} %`),
          },
          {
            label: "Errores",
            value: (row) => row.counts && errorTotal(row.counts),
            cell: (row) => row.counts && <ErrorCountBadges counts={row.counts} />,
          },
        ]}
      />
    </section>
  );
}

function Time({ stats }: { stats: PlayerStats }) {
  const { time } = stats;
  if (!time.think_time.some((b) => b.moves)) return null;
  return (
    <section className="card">
      <h2>Gestión del tiempo</h2>
      <div className="stats stats-inline">
        {PHASES.map((phase) => (
          <StatTile
            key={phase}
            value={`${formatNumber(time.avg_seconds_by_phase[phase])} s`}
            label={`por jugada en ${PHASE_LABELS[phase].toLowerCase()}`}
          />
        ))}
        <StatTile
          value={`${formatNumber(time.low_clock_moves_pct)} %`}
          label="de jugadas con menos del 10 % del tiempo"
        />
        <StatTile
          value={String(time.losses_on_time)}
          label={`derrotas por tiempo (${time.wins_on_time} victorias)`}
        />
        <StatTile
          value={`${formatNumber(time.avg_clock_left_pct_end_of_losses, 0)} %`}
          label="del tiempo te queda de media al perder"
        />
      </div>
      <div className="grid-2">
        <div>
          <h3>Errores graves según lo que piensas cada jugada</h3>
          <BarList
            className="seg-mistake"
            format={(v) => `${formatNumber(v)} %`}
            rows={time.think_time.map((b) => ({
              key: b.key,
              value: b.serious_pct,
              note: `${b.moves} jugadas`,
            }))}
          />
        </div>
        <div>
          <h3>Errores graves cada 100 jugadas según el reloj</h3>
          <BarList
            className="seg-mistake"
            rows={[
              { key: "menos del 10 %", value: time.serious_per_100_low_clock },
              { key: "resto", value: time.serious_per_100_otherwise },
            ]}
          />
        </div>
      </div>
    </section>
  );
}

function Openings({ stats, filter, onFilter }: SectionProps) {
  if (!stats.openings.length) return null;
  return (
    <section className="card">
      <h2>Aperturas</h2>
      <p className="muted small">Pulsa una apertura para ver todas tus estadísticas con ella.</p>
      <SortableTable
        rows={stats.openings}
        rowKey={(o) => `${o.opening}-${o.color}`}
        columns={[
          {
            label: "Apertura",
            first: "asc",
            value: (o) => openingName(o.opening),
            cell: (o) => (
              <>
                <button
                  type="button"
                  className={`link-button ${filter.opening === o.opening && filter.color === o.color ? "selected-text" : ""}`}
                  title="Filtrar por esta apertura y color"
                  onClick={() =>
                    onFilter(
                      filter.opening === o.opening && filter.color === o.color
                        ? { opening: undefined, color: undefined }
                        : { opening: o.opening, color: o.color },
                    )
                  }
                >
                  {openingName(o.opening)}
                </button>{" "}
                <Link to={`/games/${o.last_game_id}`} className="muted small" title="Última partida con esta apertura">
                  última ↗
                </Link>
              </>
            ),
          },
          { label: "Color", first: "asc", value: (o) => COLOR_LABELS[o.color] },
          { label: "Partidas", value: (o) => o.games },
          {
            label: "Resultados",
            title: "Se ordena por el porcentaje de puntos",
            className: "cell-bar",
            value: (row) => row.score_pct,
            cell: (o) => <ResultBar label="" record={o} />,
          },
          { label: "Precisión", value: (o) => o.accuracy, cell: (o) => formatNumber(o.accuracy) },
          {
            label: "Decididas pronto",
            title: "Partidas perdidas o empatadas por un error antes de la jugada 16",
            value: (o) => o.decided_early,
            cell: (o) => o.decided_early || "",
          },
        ]}
      />
      <ResultLegend />
    </section>
  );
}

/** Inaccuracies, mistakes and blunders together, to sort by them. */
const errorTotal = (counts: ErrorCounts) =>
  ERROR_CLASSES.reduce((sum, cls) => sum + counts[cls], 0);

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

function Monthly({ stats, filter, onFilter }: SectionProps) {
  if (stats.monthly.length < 2) return null;
  return (
    <section className="card">
      <h2>Mes a mes</h2>
      <SortableTable
        rows={[...stats.monthly].reverse()}
        rowKey={(m) => m.month}
        rowProps={(m) => monthRow(m.month, filter, onFilter)}
        columns={[
          {
            label: "Mes",
            value: (m) => m.month,
            cell: (m) => monthName(m.month),
          },
          {
            label: "Resultados",
            title: "Se ordena por el porcentaje de puntos",
            className: "cell-bar",
            value: (row) => row.score_pct,
            cell: (m) => <ResultBar label="" record={m} />,
          },
          { label: "Precisión", value: (m) => m.accuracy, cell: (m) => formatNumber(m.accuracy) },
          {
            label: "ACPL",
            title: "Centésimas de peón perdidas de media por jugada: cuanto menos, mejor",
            first: "asc",
            value: (m) => m.acpl,
            cell: (m) => formatNumber(m.acpl, 0),
          },
        ]}
      />
    </section>
  );
}

const GAMES_PAGE = 25;
const OUTCOME_ORDER = { loss: 0, draw: 1, win: 2 };

function GamesList({ stats }: { stats: PlayerStats }) {
  const [all, setAll] = useState(false);
  const games = [...stats.timeline].reverse();
  return (
    <section className="card">
      <div className="card-header">
        <h2>Partidas ({games.length})</h2>
      </div>
      <SortableTable
        rows={games}
        rowKey={(g) => g.game_id}
        limit={all ? undefined : GAMES_PAGE}
        columns={[
          { label: "Fecha", value: (g) => g.played_at, cell: (g) => formatDate(g.played_at) },
          {
            label: "Rival",
            first: "asc",
            value: (g) => g.opponent,
            cell: (g) => <Link to={`/games/${g.game_id}`}>{g.opponent}</Link>,
          },
          { label: "Color", first: "asc", value: (g) => COLOR_LABELS[g.user_color] },
          {
            label: "Apertura",
            first: "asc",
            className: "opening",
            value: (g) => g.opening && openingName(g.opening),
            cell: (g) => (g.opening ? openingName(g.opening) : "—"),
          },
          {
            label: "Ritmo",
            first: "asc",
            value: (g) => formatTimeControl(g.time_control),
          },
          {
            label: "Resultado",
            value: (g) => OUTCOME_ORDER[g.outcome],
            cell: (g) => (
              <>
                <ResultBadge result={g.outcome} />{" "}
                <span className="muted small">{TERMINATION_LABELS[g.termination] ?? ""}</span>
              </>
            ),
          },
          {
            label: "Δ ELO",
            title: "ELO del rival menos el tuyo, antes de la partida",
            value: (g) => g.rating_gap,
            cell: (g) => (g.rating_gap === null ? "—" : `${g.rating_gap > 0 ? "+" : ""}${g.rating_gap}`),
          },
          { label: "Precisión", value: (g) => g.accuracy, cell: (g) => formatNumber(g.accuracy) },
          { label: "??", title: "Errores graves", value: (g) => g.blunders, cell: (g) => g.blunders ?? "—" },
        ]}
      />
      {games.length > GAMES_PAGE && (
        <button type="button" className="link-button" onClick={() => setAll(!all)}>
          {all ? "Ver menos" : `Ver las ${games.length}`}
        </button>
      )}
    </section>
  );
}

function WorstGames({ stats }: { stats: PlayerStats }) {
  if (!stats.worst_games.length) return null;
  return (
    <section className="card">
      <h2>Partidas con más errores</h2>
      <SortableTable
        rows={stats.worst_games}
        rowKey={(g) => g.game_id}
        columns={[
          { label: "Fecha", value: (g) => g.played_at, cell: (g) => formatDate(g.played_at) },
          {
            label: "Rival",
            first: "asc",
            value: (g) => g.opponent,
            cell: (g) => <Link to={`/games/${g.game_id}`}>{g.opponent}</Link>,
          },
          {
            label: "Apertura",
            first: "asc",
            className: "opening",
            value: (g) => g.opening && openingName(g.opening),
            cell: (g) => (g.opening ? openingName(g.opening) : "—"),
          },
          {
            label: "Resultado",
            value: (g) => OUTCOME_ORDER[g.outcome],
            cell: (g) => <ResultBadge result={g.outcome} />,
          },
          {
            label: "Errores",
            value: (g) => errorTotal(g.counts),
            cell: (g) => <ErrorCountBadges counts={g.counts} />,
          },
          { label: "Precisión", value: (g) => g.accuracy, cell: (g) => formatNumber(g.accuracy) },
        ]}
      />
    </section>
  );
}
