import { useEffect, useRef } from "react";
import { useLocation, useNavigate } from "react-router-dom";

import { useSync } from "../sync";

/** "2 h", "15 min", "unos segundos". */
function relative(seconds: number): string {
  const abs = Math.abs(seconds);
  if (abs < 60) return "unos segundos";
  if (abs < 3600) return `${Math.round(abs / 60)} min`;
  if (abs < 86_400) return `${Math.round(abs / 3600)} h`;
  return `${Math.round(abs / 86_400)} d`;
}

const REFINING_TITLE = "Puedes seguir usando Teachess: lo que tú pidas va primero";

/** Menu footer: last automatic sync with Chess.com/Lichess and a button to sync now. */
export function SyncIndicator() {
  const { sync: status, error, running, syncNow } = useSync();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  // Who asks for their new game wants to see it, unless they have gone elsewhere meanwhile.
  const asked = useRef<{ from: string; before: string | undefined } | null>(null);
  const latest = status?.job;
  useEffect(() => {
    if (!asked.current) return;
    if (pathname !== asked.current.from) asked.current = null;
    else if (!latest || latest.id === asked.current.before) return;
    else if (latest.game_id !== null) {
      asked.current = null;
      navigate(`/games/${latest.game_id}`, { state: { job: latest } });
    } else if (latest.status === "done" || latest.status === "error") asked.current = null;
  }, [latest, pathname, navigate]);
  if (!status) return null;
  const refining =
    status.history !== null
      ? `Descargando tus partidas antiguas${status.history ? ` (${status.history})` : ""}…`
      : status.refining
        ? `Analizando ${status.refining} partida${status.refining === 1 ? "" : "s"} en segundo plano…`
        : null;
  if (!status.configured) {
    return refining ? (
      <div className="sync">
        <span title={REFINING_TITLE}>
          <span className="spinner spinner-small" aria-hidden="true" /> {refining}
        </span>
      </div>
    ) : null;
  }

  const job = status.job;
  const now = Date.now() / 1000;
  let label: string;
  let title = `Importa y analiza tus partidas nuevas de ${Object.values(status.users).join(", ")}`;
  if (running) {
    label = job?.message || "Sincronizando…";
  } else if (refining && job?.status !== "error") {
    label = refining;
    title = REFINING_TITLE;
  } else if (job?.status === "error") {
    label = "Error al sincronizar";
    title = job.error ?? title;
  } else if (job?.status === "done") {
    const checked = Math.max(job.created_at, status.checked_at ?? 0);
    label = `Sincronizado hace ${relative(now - checked)}`;
    if (job.result?.new && checked === job.created_at) label += ` · ${job.result.new} nueva(s)`;
  } else {
    label = "Sin sincronizar";
  }
  if (!running && status.next_run_at && status.next_run_at > now) {
    title += ` · próxima en ${relative(status.next_run_at - now)}`;
  }

  return (
    <div className="sync">
      <span className={job?.status === "error" || error ? "sync-error" : undefined} title={error ?? title}>
        {(running || label === refining) && <span className="spinner spinner-small" aria-hidden="true" />} {label}
      </span>
      <button
        type="button"
        className="icon-button"
        onClick={() => {
          asked.current = { from: pathname, before: latest?.id };
          syncNow();
        }}
        disabled={running}
        aria-label="Sincronizar ahora"
        title="Sincronizar ahora"
      >
        ↻
      </button>
    </div>
  );
}
