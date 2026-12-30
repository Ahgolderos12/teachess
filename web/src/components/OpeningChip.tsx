import { useEffect, useState } from "react";
import { Link } from "react-router-dom";

import { COLOR_LABELS, lineText, openingName, winPct } from "../format";
import { MiniBoard } from "./MiniBoard";
import { Moves } from "./Moves";
import type { Color, OpeningMove, ResultRecord } from "../types";

const START = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
const STEP_MS = 550;

export function openingPath(family: string, color: Color): string {
  return `/openings?${new URLSearchParams({ opening: family, color })}`;
}

/**
 * The opening of a game, with its position in small. Pointing at it plays the opening on a
 * bigger board; clicking goes to its card in Aperturas.
 */
export function OpeningChip({
  name,
  family,
  color,
  line,
  record,
}: {
  name: string | null;
  family: string | null;
  color: Color;
  line: OpeningMove[];
  record: ResultRecord | null;
}) {
  const [open, setOpen] = useState(false);
  const final = line.at(-1);
  const content = (
    <>
      <span className="opening-chip-board">
        <MiniBoard fen={final?.fen ?? START} orientation={color} />
      </span>
      <span className="opening-chip-text">
        <strong>{openingName(name)}</strong>
        {record && record.games > 1 && (
          <span title={`En ${record.games} partidas con ${COLOR_LABELS[color].toLowerCase()}`}>
            {winPct(record)}&nbsp;% ganadas
          </span>
        )}
      </span>
    </>
  );
  return (
    <span
      className="opening-anchor"
      onPointerEnter={(e) => e.pointerType === "mouse" && setOpen(true)}
      onPointerLeave={() => setOpen(false)}
      onFocus={(e) => e.target.matches(":focus-visible") && setOpen(true)}
      onBlur={() => setOpen(false)}
      onKeyDown={(e) => e.key === "Escape" && setOpen(false)}
    >
      {family ? (
        <Link to={openingPath(family, color)} className="opening-chip">
          {content}
          <svg viewBox="0 0 10 16" className="opening-chip-arrow" aria-hidden="true">
            <path d="M2 2l6 6-6 6" />
          </svg>
        </Link>
      ) : (
        <span className="opening-chip">{content}</span>
      )}
      {open && line.length > 0 && (
        <span className="opening-preview">
          <OpeningReplay line={line} color={color} />
          <Moves text={lineText(START, line.map((m) => m.san))} />
        </span>
      )}
    </span>
  );
}

/** Plays the first moves once, from the starting position. */
export function OpeningReplay({ line, color }: { line: OpeningMove[]; color: Color }) {
  const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const [step, setStep] = useState(still ? line.length : 0);
  useEffect(() => {
    if (step >= line.length) return;
    const timer = window.setTimeout(() => setStep(step + 1), STEP_MS);
    return () => window.clearTimeout(timer);
  }, [step, line.length]);
  const shown = line[step - 1];
  return <MiniBoard fen={shown?.fen ?? START} lastMove={shown?.uci} orientation={color} />;
}
