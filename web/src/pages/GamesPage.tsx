import { useEffect, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";

import { api } from "../api";
import { Alert, JobProgress, Loading } from "../components/common";
import { GameCard } from "../components/GameCard";
import { GamesForm } from "../components/GamesForm";
import { RecordBar } from "../components/RecordBar";
import {
  groupByDate,
  parseSort,
  searchGames,
  type SortKey,
  sortGames,
  SORTS,
} from "../gamesList";
import { useSection } from "../sections";
import type { Direction } from "../sorting";
import { useStatus } from "../status";
import { useSync, useSyncListProgress } from "../sync";
import type { AnalysisResult, GameRow, Job } from "../types";

const FILTERS: Record<string, { label: string; test: (game: GameRow) => boolean }> = {
  all: { label: "Todas", test: () => true },
  wins: { label: "Victorias", test: (g) => g.user_result === "win" },
  losses: { label: "Derrotas", test: (g) => g.user_result === "loss" },
  draws: { label: "Tablas", test: (g) => g.user_result === "draw" },
  slipped: { label: "Se te escaparon", test: (g) => g.slipped },
  blunders: { label: "Con errores graves", test: (g) => (g.summary?.counts.blunder ?? 0) > 0 },
};
const HINTS: Record<string, string> = {
  slipped: "Llegaste a tener una posición ganadora y no ganaste.",
};
const HIDE_KEY = "teachess.hideUnanalysed"; // remembered by the browser
const PAGE = 20; // cards shown at first and added each time

export function GamesPage() {
  const { status, reload: reloadStatus } = useStatus();
  const [params, setParams] = useSearchParams();
  const user = params.get("user") ?? "";
  const filter = FILTERS[params.get("show") ?? ""] ? params.get("show")! : "all";
  const query = params.get("q") ?? "";
  const [sort, direction] = parseSort(params.get("sort"), params.get("dir"));
  // Empty values are left out of the address.
  const change = (values: Record<string, string>) => {
    setParams(
      (current) => {
        const next = new URLSearchParams(current);
        for (const [key, value] of Object.entries(values)) {
          if (value) next.set(key, value);
          else next.delete(key);
        }
        return next;
      },
      { replace: true },
    );
  };
  const setParam = (key: string, value: string) => change({ [key]: value, n: "" });
  // Local copy: the address updates in a transition, too late for a text field.
  const [search, setSearch] = useState(query);
  useEffect(() => setSearch((typed) => (typed.trim() === query ? typed : query)), [query]);
  const games = useSection("games", user);
  const { sync, running: syncing, refresh: refreshSync } = useSync();
  useSyncListProgress(games.reload);
  const [hide, setHide] = useState(() => localStorage.getItem(HIDE_KEY) === "1");
  const [job, setJob] = useState<Job<AnalysisResult> | null>(null);
  const [startError, setStartError] = useState<string | null>(null);
  const navigate = useNavigate();

  const users = status?.users ?? [];
  const all = games.data?.games ?? [];
  const pending = all.filter((g) => g.analyzed_depth === null);
  const pendingUsers = [...new Set(pending.map((g) => g.username))];
  const analysisTarget = user || (pendingUsers.length === 1 ? pendingUsers[0] : undefined);

  const analysePending = async () => {
    if (!analysisTarget) return;
    setStartError(null);
    try {
      setJob(await api.startAnalysis({ user: analysisTarget }));
    } catch (err) {
      setStartError(err instanceof Error ? err.message : String(err));
    }
  };

  const listed = hide ? all.filter((g) => g.analyzed_depth !== null) : all;
  const shown = sortGames(
    searchGames(listed.filter(FILTERS[filter]!.test), query),
    sort,
    direction,
  );
  const visible = Math.max(PAGE, Number(params.get("n")) || 0); // kept when coming back from a game
  const cards = shown.slice(0, visible);
  const groups = sort === "date" ? groupByDate(cards, new Date()) : [{ title: "", record: null, games: cards }];

  if (status && status.games === 0) {
    return (
      <section className="empty">
        <h1>Bienvenido a Teachess</h1>
        <p>
          Importa tus partidas de Chess.com, Lichess o un archivo PGN. Teachess las analiza con
          Stockfish y te enseña tus errores jugada a jugada, valorados con criterio humano.
        </p>
        <button type="button" className="button button-large" onClick={() => navigate("/import")}>
          Importar partidas
        </button>
      </section>
    );
  }

  return (
    <section className="games-page">
      <div className="page-header">
        <h1>Partidas</h1>
        <div className="toolbar">
          {users.length > 1 && (
            <label className="field-inline">
              Jugador
              <select
                value={user}
                onChange={(e) => setParam("user", e.target.value)}
              >
                <option value="">Todos</option>
                {users.map((u) => (
                  <option key={u} value={u}>
                    {u}
                  </option>
                ))}
              </select>
            </label>
          )}
          {status?.stockfish && pending.length > 0 && analysisTarget && !job && !syncing && !sync?.refining && (
            <button type="button" className="button" onClick={analysePending}>
              Analizar pendientes ({pending.length})
            </button>
          )}
          <Link to="/import" className="button button-secondary">
            Importar
          </Link>
        </div>
      </div>

      {startError && <Alert kind="error">{startError}</Alert>}
      {job && (
        <JobProgress
          job={job}
          onProgress={games.reload}
          onFinish={() => {
            games.reload();
            reloadStatus();
            refreshSync();
          }}
          renderResult={(result) => (
            <Alert kind="success">
              Análisis terminado: {result.analyzed} partida(s). Ya puedes verlas; las afino en segundo plano.{" "}
              <button type="button" className="link-button" onClick={() => setJob(null)}>
                Cerrar
              </button>
            </Alert>
          )}
        />
      )}
      {status?.stockfish && pending.length > 0 && !analysisTarget && (
        <p className="muted small">Elige un jugador para analizar sus partidas pendientes.</p>
      )}

      {games.error && <Alert kind="error">{games.error}</Alert>}
      {games.loading && !games.data ? (
        <Loading />
      ) : (
        <>
          {(user || users.length === 1) && (
            <GamesForm games={all} average={games.data?.average_accuracy ?? null} />
          )}
          <div className="choices game-filters" role="group" aria-label="Qué partidas ver">
            {Object.entries(FILTERS).map(([key, { label, test }]) => {
              const count = listed.filter(test).length;
              if (count === 0 && key !== filter && key !== "all") return null;
              return (
                <button
                  key={key}
                  type="button"
                  className="choice"
                  aria-pressed={key === filter}
                  title={HINTS[key]}
                  onClick={() => setParam("show", key === "all" ? "" : key)}
                >
                  {label} <span className="choice-count">{count}</span>
                </button>
              );
            })}
          </div>
          <div className="list-tools">
            <input
              type="search"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setParam("q", e.target.value.trim());
              }}
              placeholder="Buscar rival o apertura"
              aria-label="Buscar por rival o apertura"
            />
            <label className="field-inline">
              <span className="list-tools-label">Ordenar por</span>
              <select
                aria-label="Ordenar por"
                value={sort}
                onChange={(e) => {
                  const key = e.target.value as SortKey;
                  change({ sort: key === "date" ? "" : key, dir: "", n: "" });
                }}
              >
                {Object.entries(SORTS).map(([key, { label }]) => (
                  <option key={key} value={key}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="button"
              className="button button-secondary"
              onClick={() => {
                const next = direction === "asc" ? "desc" : "asc";
                setParam("dir", next === SORTS[sort].first ? "" : next);
              }}
              title="Invertir el orden"
            >
              {directionLabel(sort, direction)}
            </button>
            {pending.length > 0 && (
              <button
                type="button"
                className="choice"
                aria-pressed={hide}
                onClick={() => {
                  localStorage.setItem(HIDE_KEY, hide ? "0" : "1");
                  setHide(!hide);
                }}
              >
                Ocultar sin analizar <span className="choice-count">{pending.length}</span>
              </button>
            )}
            <span className="muted" role="status">
              {shown.length} {shown.length === 1 ? "partida" : "partidas"}
            </span>
          </div>
          {groups.map(({ title, record, games: inGroup }) => (
            <section key={title} className="game-group">
              {record && (
                <header>
                  <h2>{title}</h2>
                  {record.games > 1 && <RecordBar record={record} />}
                </header>
              )}
              {inGroup.map((game) => (
                <GameCard key={game.id} game={game} />
              ))}
            </section>
          ))}
          {shown.length > visible && (
            <button
              type="button"
              className="button button-secondary games-more"
              onClick={() => change({ n: String(visible + PAGE) })}
            >
              Ver {Math.min(PAGE, shown.length - visible)} más
            </button>
          )}
          {shown.length === 0 && <p className="muted">{query ? `No hay partidas que coincidan con «${query}».` : "No hay partidas de este tipo."}</p>}
        </>
      )}
    </section>
  );
}

function directionLabel(sort: SortKey, direction: Direction): string {
  if (sort === "date") return direction === "desc" ? "Más recientes" : "Más antiguas";
  if (sort === "opponent" || sort === "opening") return direction === "asc" ? "A → Z" : "Z → A";
  return direction === "desc" ? "Mayor a menor" : "Menor a mayor";
}
