import { useEffect, useRef, useState } from "react";

const ROLL_MS = 450;

/**
 * A figure that counts up or down to its new value, lit in green or red as it does. `of` names
 * what it measures: while Stockfish refines the same move, the colour still compares with the
 * figure of the move before.
 */
export function RollingNumber({ value, of, suffix = "" }: { value: number | null; of: string; suffix?: string }) {
  const [shown, setShown] = useState(value);
  const [change, setChange] = useState<{ trend: "up" | "down"; id: number } | null>(null);
  const onScreen = useRef(value); // also halfway through a roll, when moves are passed quickly
  const known = useRef(value); // the last figure, kept while the next one is being worked out
  const base = useRef({ of, value: null as number | null }); // what `of` is compared with

  useEffect(() => {
    if (base.current.of !== of) base.current = { of, value: known.current };
    const before = base.current.value;
    const from = onScreen.current ?? known.current;
    if (value !== null) known.current = value;
    const show = (next: number | null) => {
      onScreen.current = next;
      setShown(next);
    };
    if (value === null || before === null || value === before) {
      setChange(null);
    } else {
      const trend = value > before ? "up" : "down";
      setChange((last) => ({ trend, id: (last?.id ?? 0) + 1 }));
    }
    if (value === null || from === null || from === value || window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      show(value);
      return;
    }
    const start = performance.now();
    let frame = requestAnimationFrame(function step(now) {
      const t = Math.min(1, Math.max(0, (now - start) / ROLL_MS));
      show(Math.round(from + (value - from) * (1 - (1 - t) ** 3)));
      if (t < 1) frame = requestAnimationFrame(step);
    });
    return () => cancelAnimationFrame(frame);
  }, [value, of]);

  return (
    // The key restarts the glow when two moves in a row go the same way.
    <strong key={change?.id ?? 0} className={`rolling ${change ? `rolling-${change.trend}` : ""}`}>
      <span aria-hidden="true">{shown === null ? "–" : `${shown}${suffix}`}</span>
      <span className="sr-only">{value === null ? "sin dato" : `${value}${suffix}`}</span>
    </strong>
  );
}
