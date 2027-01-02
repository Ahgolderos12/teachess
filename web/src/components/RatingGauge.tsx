import { useCountUp } from "../motion";

const MAX = 3000;
const MARKS = [0, 500, 1000, 1500, 2000, 2500, 3000];
const START = -210; // degrees; 0 points right
const SWEEP = 240;
const R = 80;

const angle = (rating: number) => START + (Math.min(MAX, Math.max(0, rating)) / MAX) * SWEEP;
const point = (degrees: number, radius: number) => {
  const a = (degrees * Math.PI) / 180;
  return `${(radius * Math.cos(a)).toFixed(2)} ${(radius * Math.sin(a)).toFixed(2)}`;
};
const arc = (from: number, to: number) => `M${point(from, R)}A${R} ${R} 0 ${to - from > 180 ? 1 : 0} 1 ${point(to, R)}`;

/** The estimated rating on a dial, with a white mark at the real one. */
export function RatingGauge({ estimate, rating }: { estimate: number | null; rating: number }) {
  const end = angle(estimate ?? 0);
  const real = angle(rating);
  const counted = useCountUp(estimate ?? 0);
  return (
    <div className="gauge">
      <svg
        viewBox="-122 -104 244 160"
        role="img"
        aria-label={estimate === null ? `ELO estimado: aún sin datos. Tu ELO es ${rating}.` : `ELO estimado ${estimate}. Tu ELO es ${rating}.`}
      >
        <path className="gauge-track" d={arc(START, START + SWEEP)} />
        {estimate !== null && <path className="gauge-value" d={arc(START, end)} pathLength={1} />}
        <path className="gauge-real" d={`M${point(real, R - 12)}L${point(real, R + 12)}`} />
        {MARKS.map((mark) => {
          const at = angle(mark);
          const [x, y] = point(at, R + 17).split(" ");
          const side = Math.cos((at * Math.PI) / 180);
          return (
            <text key={mark} x={x} y={y} dy="0.35em" textAnchor={side > 0.1 ? "start" : side < -0.1 ? "end" : "middle"}>
              {mark}
            </text>
          );
        })}
      </svg>
      <p>
        <strong>{estimate === null ? "—" : counted}</strong>
        <span>ELO estimado</span>
      </p>
    </div>
  );
}
