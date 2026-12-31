import { useEffect, useRef, useState } from "react";

const MAX = 100;
const STRIP = Array.from({ length: MAX + 1 }, (_, n) => n % 10).join("\n");
const DIGIT_PX = 38; // line-height of .rolling: whole pixels, or the error adds up along the strip
const PLACES = [100, 10, 1];

/**
 * A figure from 0 to 100 whose digits roll up or down to the new value, lit in green or red as
 * they do. `of` names what it measures: while Stockfish refines the same move, the colour still
 * compares with the figure of the move before.
 *
 * It also rolls when the system asks for less motion: Windows does so just by turning its own
 * window animations off, and the player asked for this one.
 */
export function RollingNumber({ value, of, suffix = "" }: { value: number | null; of: string; suffix?: string }) {
  const [change, setChange] = useState<{ trend: "up" | "down"; id: number } | null>(null);
  const known = useRef(value); // the last figure, kept while the next one is being worked out
  const base = useRef({ of, value: null as number | null }); // what `of` is compared with

  useEffect(() => {
    if (base.current.of !== of) base.current = { of, value: known.current };
    const before = base.current.value;
    if (value !== null) known.current = value;
    if (value === null || before === null || value === before) {
      setChange(null);
    } else {
      const trend = value > before ? "up" : "down";
      setChange((last) => ({ trend, id: (last?.id ?? 0) + 1 }));
    }
  }, [value, of]);

  const figure = value ?? known.current ?? 0;
  return (
    <strong className={`rolling ${change ? `rolling-${change.trend}` : ""}`}>
      {/* The key restarts the glow when two moves in a row go the same way. */}
      {change && <span key={change.id} className="rolling-glow" aria-hidden="true" />}
      <span className="rolling-figure" data-empty={value === null || undefined} aria-hidden="true">
        {PLACES.map((place) => {
          const at = Math.floor(figure / place); // as many steps as the figure has passed
          return (
            <span key={place} className="rolling-digit" data-blank={(place > 1 && at === 0) || undefined}>
              <span style={{ transform: `translateY(${-at * DIGIT_PX}px)` }}>{STRIP}</span>
            </span>
          );
        })}
        {suffix}
      </span>
      <span className="sr-only">{value === null ? "sin dato" : `${value}${suffix}`}</span>
    </strong>
  );
}
