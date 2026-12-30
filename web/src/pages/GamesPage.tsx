import { type ReactNode, useEffect, useState } from "react";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router-dom";

import { api } from "../api";
import { Sparkline } from "../components/charts";
import { Alert, JobProgress, Loading, ResultBadge } from "../components/common";
import { formatDate, formatNumber, formatTimeControl, openingName, PLATFORM_LABELS } from "../format";
import { type Direction, parseSort, searchGames, type SortKey, sortGames, SORTS } from "../gamesList";
import { useAsync } from "../hooks";
import { useStatus } from "../status";
import { useSync, useSyncProgress } from "../sync";
import type { AnalysisResult, GameRow, Job } from "../types";

const FILTERS: Record<string, { label: string; test: (game: GameRow) => boolean }> = {
  all: { label: "Todas", test: () => true },
  wins: { label: "Victorias", test: (g) => g.user_result === "win" },
  losses: { label: "Derrotas", test: (g) => g.user_result === "loss" },
  blunders: { label: "Con errores graves", test: (g) => (g.summary?.counts.blunder ?? 0) > 0 },
};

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
  const setParam = (key: string, value: string) => change({ [key]: value });
  // Local copy: the address updates in a transition, too late for a text field.
  const [search, setSearch] = useState(query);
  useEffect(() => setSearch((typed) => (typed.trim() === query ? typed : query)), [query]);
  const games = useAsync(() => api.games(user || undefined), [user]);
  const { running: syncing, refresh: refreshSync } = useSync();
  useSyncProgress(games.reload);
  const [job, setJob] = useState<Job<AnalysisResult> | null>(null);
  const [startError, setStartError] = useState<string | null>(null);
  const navigate = useNavigate();

  const users = status?.users ?? [];
  const pending = (games.data ?? []).filter((g) => g.analyzed_depth === null);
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

  const shown = sortGames(
    searchGames((games.data ?? []).filter(FILTERS[filter]!.test), query),
    sort,
    direction,
  );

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
    <section>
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
          {status?.stockfish && pending.length > 0 && analysisTarget && !job && !syncing && (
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
          <div className="choices" role="group" aria-label="Qué partidas ver">
            {Object.entries(FILTERS).map(([key, { label }]) => (
              <button
                key={key}
                type="button"
                className="choice"
                aria-pressed={key === filter}
                onClick={() => setParam("show", key === "all" ? "" : key)}
              >
                {label}
              </button>
            ))}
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
                  change({ sort: key === "date" ? "" : key, dir: "" });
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
            <span className="muted" role="status">
              {shown.length} {shown.length === 1 ? "partida" : "partidas"}
            </span>
          </div>
          <div className="game-rows">
            {shown.map((game) => (
              <GameLink key={game.id} game={game} />
            ))}
          </div>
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

function GameLink({ game }: { game: GameRow }) {
  const blunders = game.summary?.counts.blunder ?? 0;
  const { search } = useLocation(); // so the game page can come back to this same list
  return (
    <Link to={`/games/${game.id}`} state={{ list: search }} className="game-row" title={PLATFORM_LABELS[game.platform]}>
      <ResultBadge result={game.user_result} />
      <span className="game-row-name">
        <strong>{game.opponent}</strong>
        <span className="muted">
          {openingName(game.opening)}, {game.user_color === "white" ? "blancas" : "negras"}
        </span>
      </span>
      <Sparkline values={game.win_curve} />
      <Pair label="Precisión" own={game.summary?.accuracy} rival={game.summary?.opponent_accuracy} />
      <Pair label="ELO" own={game.user_elo} rival={game.opponent_elo}>
        <RatingChange change={game.rating_change} />
      </Pair>
      <span className="game-row-end">
        <span className={blunders ? "error-text" : ""}>
          {!game.summary
          ? ""
          : blunders
            ? `${blunders} ${blunders === 1 ? "error grave" : "errores graves"}`
            : "Sin errores graves"}
        </span>
        <span className="muted">
          {formatDate(game.played_at)} · {formatTimeControl(game.time_control)}
        </span>
      </span>
    </Link>
  );
}

/** A figure of the player with the rival's underneath. */
function Pair({
  label,
  own,
  rival,
  children,
}: {
  label: string;
  own?: number | null;
  rival?: number | null;
  children?: ReactNode; // next to the player's figure
}) {
  const text = (value?: number | null) => (value == null ? "—" : formatNumber(value, 0));
  return (
    <span className={`game-row-pair${children ? " game-row-elo" : ""}`}>
      <span>
        {label} <strong>{text(own)}</strong>
        {children}
      </span>
      <span className="muted">rival {text(rival)}</span>
    </span>
  );
}

/** Rating points the game gave (green triangle up) or cost (red one down). */
function RatingChange({ change }: { change?: number | null }) {
  if (change == null) return null;
  if (change === 0) {
    return (
      <span className="rating-change muted" title="Tu ELO no cambió con esta partida">
        =
      </span>
    );
  }
  const won = change > 0;
  const points = Math.abs(change);
  const text = `${won ? "Ganaste" : "Perdiste"} ${points} ${points === 1 ? "punto" : "puntos"} de ELO`;
  return (
    <span className={`rating-change ${won ? "rating-up" : "rating-down"}`} title={text}>
      <svg viewBox="0 0 10 8" width="10" height="8" aria-hidden="true">
        <path d={won ? "M5 0 10 8H0Z" : "M0 0H10L5 8Z"} fill="currentColor" />
      </svg>
      <span aria-hidden="true">{points}</span>
      <span className="sr-only">{text}</span>
    </span>
  );
}
