import { useEffect, useRef, useState } from "react";

const ROLL_MS = 450;

/** A figure that counts up or down to its new value, lit in green or red as it does. */
export function RollingNumber({ value, suffix = "" }: { value: number | null; suffix?: string }) {
  const [shown, setShown] = useState(value);
  const [change, setChange] = useState<{ trend: "up" | "down"; id: number } | null>(null);
  const onScreen = useRef(value); // also halfway through a roll, when moves are passed quickly
  const target = useRef(value);

  useEffect(() => {
    const from = onScreen.current;
    const previous = target.current;
    target.current = value;
    const show = (next: number | null) => {
      onScreen.current = next;
      setShown(next);
    };
    if (value === null || previous === null || from === null) {
      setChange(null);
      show(value);
      return;
    }
    if (value !== previous) {
      setChange((last) => ({ trend: value > previous ? "up" : "down", id: (last?.id ?? 0) + 1 }));
    }
    if (from === value) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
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
  }, [value]);

  return (
    // The key restarts the glow when two moves in a row go the same way.
    <strong key={change?.id ?? 0} className={`rolling ${change ? `rolling-${change.trend}` : ""}`}>
      <span aria-hidden="true">{shown === null ? "–" : `${shown}${suffix}`}</span>
      <span className="sr-only">{value === null ? "sin dato" : `${value}${suffix}`}</span>
    </strong>
  );
}
