import { type CSSProperties, Fragment, type MouseEvent } from "react";

import { BADGES } from "../badges";
import { bookExitLabel, evalBarShare, formatPct } from "../format";
import type { BookExit, Color, Evaluation, GameMove } from "../types";
import { type Cursor, inGame, type Variation } from "../variations";
import { MoveBadge } from "./MoveBadge";
import { Moves } from "./Moves";

export const LAST_MOVE: CSSProperties = { backgroundColor: "rgba(255, 210, 0, 0.38)" };

/** White's share is the part on White's side of the board: the bottom, or the left when it lies flat. */
export function EvalBar({
  evaluation,
  orientation,
  waiting = false,
}: {
  evaluation: Evaluation | null;
  orientation: Color;
  waiting?: boolean; // Stockfish is still looking at this position
}) {
  if (!evaluation) return <div className="eval-bar eval-bar-empty" aria-hidden="true" />;
  const white = evalBarShare(evaluation.white_win_pct);
  const whiteAtBottom = orientation === "white";
  return (
    <div
      className={`eval-bar ${whiteAtBottom ? "" : "eval-bar-flipped"} ${waiting ? "eval-bar-waiting" : ""}`}
      role="img"
      aria-label={`Evaluación ${evaluation.text}, blancas ${formatPct(evaluation.white_win_pct)}`}
      title={`${evaluation.text} · blancas ${formatPct(evaluation.white_win_pct)}`}
    >
      <div className="eval-bar-white" style={{ "--share": `${white}%` } as CSSProperties} />
      <span className="eval-bar-text">{evaluation.text}</span>
    </div>
  );
}

/** The player's win probability after each ply; the dots are their mistakes. */
export function WinChart({
  start,
  moves,
  user,
  current,
  turning,
  onSelect,
  live = false,
}: {
  start: Evaluation | null;
  moves: GameMove[];
  user: Color;
  current: number;
  turning: { ply: number; label: string } | null; // the move the game turned on
  onSelect?: (ply: number, mistake: boolean) => void;
  live?: boolean; // it is being drawn: its place is kept while it is empty
}) {
  const own = (e: Evaluation) => (user === "white" ? e.white_win_pct : 100 - e.white_win_pct);
  const plies = Math.max(1, moves.length);
  const points: { ply: number; pct: number }[] = [];
  if (start) points.push({ ply: 0, pct: own(start) });
  for (const move of moves) {
    if (move.analysis) points.push({ ply: move.ply, pct: own(move.analysis.eval_after) });
  }
  if (points.length < 2 && !live) return null;
  const x = (ply: number) => (ply / plies) * 1000;
  const y = (pct: number) => 200 - pct * 2;
  const last = points[points.length - 1];
  const line = points.length < 2 ? "" : `M${points.map((p) => `${x(p.ply).toFixed(1)} ${y(p.pct).toFixed(1)}`).join("L")}`;
  const end = last ? x(last.ply).toFixed(1) : "0";

  const pickPly = (event: MouseEvent<SVGSVGElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    onSelect?.(Math.round(((event.clientX - rect.left) / rect.width) * plies), false);
  };

  return (
    <>
      {turning && (
        <div className="win-chart-turning">
          <button
            type="button"
            className={x(turning.ply) > 500 ? "win-chart-turning-left" : ""}
            style={{ left: `${x(turning.ply) / 10}%` }}
            onClick={() => onSelect?.(turning.ply, true)}
          >
            {turning.label}
          </button>
        </div>
      )}
      <div className="win-chart">
        <svg
          viewBox="0 0 1000 200"
          preserveAspectRatio="none"
          onClick={onSelect && pickPly}
          role="img"
          aria-label="Tu probabilidad de ganar jugada a jugada"
        >
          <path className="win-chart-area" d={line && `${line}L${end} 200L0 200z`} />
          <path className="win-chart-mid" d="M0 100H1000" vectorEffect="non-scaling-stroke" />
          {turning && (
            <path className="win-chart-turn" d={`M${x(turning.ply)} 0V200`} vectorEffect="non-scaling-stroke" />
          )}
          <path className="win-chart-line" d={line} vectorEffect="non-scaling-stroke" />
          <path className="win-chart-cursor" d={`M${x(current)} 0V200`} vectorEffect="non-scaling-stroke" />
        </svg>
        {moves
          .filter((m) => m.by_user && m.analysis && m.analysis.classification !== "ok")
          .map((m) => (
            <button
              key={m.ply}
              type="button"
              className={`win-chart-dot ${m.ply === current ? "win-chart-dot-current" : ""}`}
              style={{
                left: `${x(m.ply) / 10}%`,
                top: `${y(own(m.analysis!.eval_after)) / 2}%`,
                background: BADGES[m.analysis!.badge].color,
              }}
              disabled={!onSelect}
              onClick={() => onSelect?.(m.ply, true)}
              title={`${m.label}${m.san}: ${BADGES[m.analysis!.badge].label}`}
              aria-label={`Ir a ${m.label}${m.san}`}
            />
          ))}
        {live && last && (
          <span
            className="win-chart-head"
            style={{ left: `${x(last.ply) / 10}%`, top: `${y(last.pct) / 2}%` }}
            aria-hidden="true"
          />
        )}
      </div>
      <div className="win-chart-caption muted small">
        <span>Inicio</span>
        <span>Tu probabilidad de ganar</span>
        <span>Final</span>
      </div>
    </>
  );
}

/** Moves in pairs ("12. Nf3 Nc6"), each with its badge, where the game leaves the book, and the variations tried. */
export function MoveList({
  moves,
  book,
  variations = [],
  cursor,
  onSelect,
  onRemove,
}: {
  moves: GameMove[];
  book: BookExit | null;
  variations?: Variation[];
  cursor: Cursor;
  onSelect?: (cursor: Cursor) => void;
  onRemove?: (variation: number) => void;
}) {
  const rows: { number: number; white?: GameMove; black?: GameMove }[] = [];
  for (const move of moves) {
    let row = rows[rows.length - 1];
    if (!row || row.number !== move.move_number || (move.color === "white" && row.white)) {
      row = { number: move.move_number };
      rows.push(row);
    }
    row[move.color] = move;
  }

  const button = (move: GameMove, target: Cursor, numbered: boolean) => {
    const here = target.variation === cursor.variation && target.ply === cursor.ply && target.at === cursor.at;
    const cls = move.analysis?.classification ?? "ok";
    return (
      <button
        key={target.at}
        type="button"
        className={`move-cell move-${cls} ${move.by_user ? "move-user" : ""} ${here ? "move-current" : ""}`}
        disabled={!onSelect}
        onClick={() => onSelect?.(target)}
        aria-current={here ? "step" : undefined}
      >
        {move.analysis ? <MoveBadge badge={move.analysis.badge} /> : move.pending && <span className="badge-wait" />}
        <Moves text={numbered ? `${move.label} ${move.san}` : move.san} color={move.color} />
      </button>
    );
  };
  const cell = (move: GameMove | undefined) =>
    move ? button(move, inGame(move.ply), false) : <span className="move-cell move-empty" />;

  /** Under the move they replace; those from the final position, under the last one. */
  const branches = (row: (typeof rows)[number]) =>
    variations.filter((v) => {
      const at = Math.min(v.from + 1, moves.length);
      return row.white?.ply === at || row.black?.ply === at;
    });

  return (
    <ol className="move-list">
      {rows.map((row) => {
        const exit = [row.white, row.black].find((m) => m && m.ply === book?.exit_ply);
        return (
          <Fragment key={`${row.number}-${row.white?.ply ?? row.black?.ply}`}>
            <li className="move-row">
              <span className="move-number">{row.number}.</span>
              {cell(row.white)}
              {cell(row.black)}
            </li>
            {branches(row).map((v) => (
              <li key={v.id} className="variation" aria-label={`Variante desde la jugada ${v.moves[0]!.label}`}>
                {v.moves.map((move, i) =>
                  button(
                    move,
                    { ply: v.from, variation: v.id, at: i + 1 },
                    i === 0 || move.color === "white",
                  ),
                )}
                {onRemove && (
                  <button
                    type="button"
                    className="variation-remove"
                    onClick={() => onRemove(v.id)}
                    aria-label="Quitar esta variante"
                    title="Quitar esta variante"
                  >
                    ×
                  </button>
                )}
              </li>
            ))}
            {book && exit && <li className="book-exit"><Moves text={bookExitLabel(book, exit)} /></li>}
          </Fragment>
        );
      })}
    </ol>
  );
}
