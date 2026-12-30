import { Fragment } from "react";

import { explanationColor, type MoveColor, type PieceLetter, splitMoves } from "../moves";
import type { Color, Explanation } from "../types";
import { SHAPES } from "./Board";

/** A text with its moves in figurines: the knight and "a4" instead of "Na4". */
export function Moves({ text, color }: { text: string; color?: MoveColor }) {
  return (
    <span>
      {splitMoves(text, color).map((part, i) =>
        typeof part === "string" ? (
          <Fragment key={i}>{part}</Fragment>
        ) : (
          <span key={i} className="figurine-move">
            {part.before}
            <Figurine piece={part.piece} color={part.color} />
            {part.after}
          </span>
        ),
      )}
    </span>
  );
}

/** Why a move by `mover` fails, with its moves in figurines. */
export function ExplanationText({
  explanation,
  mover,
  text = explanation.text,
}: {
  explanation: Explanation;
  mover: Color;
  text?: string; // a shorter version
}) {
  return <Moves text={text} color={explanationColor(explanation, mover)} />;
}

/**
 * Drawn in the colour of the text: hollow for White, solid for Black. Hollow too when the text
 * does not say whose move it is, as in printed chess. The letter stays for copying and reading aloud.
 */
function Figurine({ piece, color }: { piece: PieceLetter; color: Color | null }) {
  const [body, detail] = SHAPES[piece]!;
  const solid = color === "black";
  return (
    <>
      <span className="sr-only">{piece}</span>
      <svg className="figurine" viewBox="6 3 33 38" aria-hidden="true">
        <path d={body} fill={solid ? "currentColor" : "none"} />
        {detail && !solid && <path d={detail} fill="none" />}
      </svg>
    </>
  );
}
