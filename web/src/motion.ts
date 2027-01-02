/**
 * Entry animations: figures that rise and charts that draw themselves as they come into view.
 * They also run when the system asks for less motion: Windows does so just by turning its own
 * window animations off, and the player asked for them.
 */
import { useEffect, useState } from "react";

const CAN_WATCH = typeof window !== "undefined" && "IntersectionObserver" in window;
const RISE_MS = 1100;

/** True once the element has come into view. Give it `ref` as its ref and `seen` as `data-seen`. */
export function useSeen(): { ref: (node: Element | null) => void; "data-seen": boolean } {
  const [node, setNode] = useState<Element | null>(null);
  const [seen, setSeen] = useState(!CAN_WATCH);
  useEffect(() => {
    if (!node || seen) return;
    const observer = new IntersectionObserver((entries) => entries.some((e) => e.isIntersecting) && setSeen(true), {
      threshold: 0.3,
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [node, seen]);
  return { ref: setNode, "data-seen": seen };
}

/** Counts from zero up to the figure; the figure itself where nothing can be seen. */
export function useCountUp(target: number): number {
  const [value, setValue] = useState(CAN_WATCH ? 0 : target);
  useEffect(() => {
    if (!CAN_WATCH) {
      setValue(target);
      return;
    }
    let frame = 0;
    let start: number | null = null;
    const tick = (now: number) => {
      start ??= now;
      const share = Math.min(1, (now - start) / RISE_MS);
      setValue(Math.round(target * (1 - (1 - share) ** 3)));
      if (share < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [target]);
  return value;
}
