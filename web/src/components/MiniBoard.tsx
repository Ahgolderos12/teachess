import { SHAPES } from "./Board";
import type { Color } from "../types";

/** A still board, light enough for lists, chips and previews. `lastMove`: squares to tint. */
export function MiniBoard({
  fen,
  orientation = "white",
  lastMove,
  label,
}: {
  fen: string;
  orientation?: Color;
  lastMove?: string; // UCI
  label?: string; // what it shows; without it the board is decoration
}) {
  const at = (square: string) => {
    const file = square.charCodeAt(0) - 97;
    const row = 8 - Number(square[1]);
    return orientation === "white" ? { x: file, y: row } : { x: 7 - file, y: 7 - row };
  };
  const tinted = lastMove ? [lastMove.slice(0, 2), lastMove.slice(2, 4)] : [];
  return (
    <svg
      className="mini-board"
      viewBox="0 0 360 360"
      {...(label ? { role: "img", "aria-label": label } : { "aria-hidden": true })}
    >
      <rect width="360" height="360" fill="#eef1dd" />
      {Array.from({ length: 64 }, (_, i) => [i % 8, Math.floor(i / 8)] as const)
        .filter(([x, y]) => (x + y) % 2 === 1)
        .map(([x, y]) => (
          <rect key={`${x}${y}`} x={x * 45} y={y * 45} width="45" height="45" fill="#6f9c7c" />
        ))}
      {tinted.map((square) => (
        <rect
          key={square}
          x={at(square).x * 45}
          y={at(square).y * 45}
          width="45"
          height="45"
          fill="rgba(255, 210, 0, 0.42)"
        />
      ))}
      {pieces(fen).map(({ square, type, white }) => {
        const [body, detail] = SHAPES[type]!;
        return (
          <g
            key={square}
            transform={`translate(${at(square).x * 45} ${at(square).y * 45})`}
            strokeWidth="1.6"
            strokeLinejoin="round"
            strokeLinecap="round"
          >
            <path d={body} fill={white ? "#fff" : "#17201c"} stroke="#17201c" />
            {detail && <path d={detail} fill="none" stroke={white ? "#17201c" : "#eef1dd"} />}
          </g>
        );
      })}
    </svg>
  );
}

function pieces(fen: string): { square: string; type: string; white: boolean }[] {
  return fen
    .split(" ")[0]!
    .split("/")
    .flatMap((row, index) => {
      let file = 0;
      return [...row].flatMap((char) => {
        if (/\d/.test(char)) {
          file += Number(char);
          return [];
        }
        const square = `${String.fromCharCode(97 + file)}${8 - index}`;
        file += 1;
        return [{ square, type: char.toUpperCase(), white: char === char.toUpperCase() }];
      });
    });
}
