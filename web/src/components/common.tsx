import { type ReactNode, useEffect, useRef } from "react";

import { CLASS_PLURALS, ERROR_CLASSES, RESULT_LABELS } from "../format";
import { useJob } from "../hooks";
import type { ErrorCounts, Job, UserResult } from "../types";

export function Alert({
  kind = "info",
  children,
}: {
  kind?: "info" | "warning" | "error" | "success";
  children: ReactNode;
}) {
  return (
    <div className={`alert alert-${kind}`} role={kind === "error" ? "alert" : "status"}>
      {children}
    </div>
  );
}

export function Loading({ label = "Cargando…" }: { label?: string }) {
  return (
    <p className="loading" aria-live="polite">
      <span className="spinner" aria-hidden="true" /> {label}
    </p>
  );
}

export function ErrorCountBadges({ counts }: { counts: ErrorCounts }) {
  return (
    <span className="count-badges">
      {ERROR_CLASSES.map((cls) => (
        <span
          key={cls}
          className={`count count-${cls} ${counts[cls] ? "" : "count-zero"}`}
          title={`${CLASS_PLURALS[cls]}: ${counts[cls]}`}
        >
          {counts[cls]}
        </span>
      ))}
    </span>
  );
}

export function ResultBadge({ result }: { result: UserResult }) {
  return <span className={`result result-${result}`}>{RESULT_LABELS[result]}</span>;
}

/** Progress of a background job; calls `onProgress` as it advances, `onFinish` at the end. */
export function JobProgress<R>({
  job: initial,
  onProgress,
  onGame,
  onFinish,
  renderResult,
}: {
  job: Job<R>;
  onProgress?: () => void;
  onGame?: (gameId: number, job: Job<R>) => void; // it brought one game: it can be opened
  onFinish?: (job: Job<R>) => void;
  renderResult?: (result: R) => ReactNode;
}) {
  const { job, error } = useJob<R>(initial, onFinish);
  const current = job?.current ?? 0;
  useEffect(() => {
    if (current > 0) onProgress?.();
  }, [current, onProgress]);
  const gameId = job?.game_id ?? null;
  const arrived = useRef(() => {});
  arrived.current = () => {
    if (gameId !== null && job) onGame?.(gameId, job);
  };
  useEffect(() => {
    arrived.current();
  }, [gameId]);
  if (error) return <Alert kind="error">{error}</Alert>;
  if (!job) return null;
  if (job.status === "error") return <Alert kind="error">{job.error}</Alert>;
  if (job.status === "done") {
    return job.result && renderResult ? <>{renderResult(job.result)}</> : null;
  }
  const pct = job.total ? Math.round((job.current / job.total) * 100) : null;
  return (
    <div className="job-progress">
      <div className="progress" aria-hidden="true">
        <div
          className={`progress-bar ${pct === null ? "progress-indeterminate" : ""}`}
          style={pct === null ? undefined : { width: `${pct}%` }}
        />
      </div>
      <p className="muted">
        {job.message || "En cola…"}
        {job.total ? ` (${job.current}/${job.total})` : ""}
      </p>
    </div>
  );
}
