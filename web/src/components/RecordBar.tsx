import type { ResultRecord } from "../types";

/** Wins, draws and losses as one bar, each with its count underneath. */
export function RecordBar({ record }: { record: ResultRecord }) {
  const parts = (
    [
      ["win", record.wins, "ganada", "ganadas"],
      ["draw", record.draws, "tablas", "tablas"],
      ["loss", record.losses, "perdida", "perdidas"],
    ] as const
  ).filter(([, count]) => count > 0);
  return (
    <div className="record-bar">
      <span className="result-bar" aria-hidden="true">
        {parts.map(([kind, count]) => (
          <span key={kind} className={`result-seg seg-${kind}`} style={{ flexGrow: count }} />
        ))}
      </span>
      <span className="record-counts small">
        {parts.map(([kind, count, one, many]) => (
          <span key={kind}>
            <span className={`outcome-dot seg-${kind}`} aria-hidden="true" /> {count} {count === 1 ? one : many}
          </span>
        ))}
      </span>
    </div>
  );
}
