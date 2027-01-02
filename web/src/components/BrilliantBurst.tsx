import type { CSSProperties } from "react";

import type { Color } from "../types";

const SPARKS = 14;
const STAR = "M0-5Q.7-.7 5 0 .7.7 0 5-.7.7-5 0-.7-.7 0-5z";

/** The light and the sparks of a brilliant move, from the square it reached. They play once. */
export function BrilliantBurst({ square, orientation }: { square: string; orientation: Color }) {
  const file = square.charCodeAt(0) - 97;
  const row = 8 - Number(square[1]);
  const at = (index: number) => `${((orientation === "white" ? index : 7 - index) + 0.5) * 12.5}%`;
  const center = { left: at(file), top: at(row) };
  return (
    <div className="brilliant-burst" aria-hidden="true">
      <div className="brilliant-wave" style={center} />
      <div className="brilliant-square" style={center} />
      <svg className="brilliant-sparks" style={center} viewBox="-50 -50 100 100">
        {Array.from({ length: SPARKS }, (_, i) => {
          const angle = (i / SPARKS) * 2 * Math.PI + 0.2;
          const reach = [44, 28, 36][i % 3]!;
          const way = { "--x": `${Math.cos(angle) * reach}px`, "--y": `${Math.sin(angle) * reach}px` };
          return (
            <g key={i} style={way as CSSProperties}>
              <path d={STAR} transform={`scale(${[1, 0.6, 0.8][i % 3]})`} fill={i % 2 ? "#fccb43" : "#fff"} stroke="#138a86" strokeWidth="0.6" />
            </g>
          );
        })}
      </svg>
    </div>
  );
}
