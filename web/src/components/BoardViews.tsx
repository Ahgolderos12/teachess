import { lineSteps } from "../format";
import type { Shown, ShownLine, View } from "../marks";
import { MoveBadge } from "./MoveBadge";
import { Moves } from "./Moves";

/** The moves of an explanation: the board follows them one by one or jumps to any of them. */
function LineSteps({ line, onStep }: { line: ShownLine; onStep: (at: number) => void }) {
  return (
    <div className="line-steps" role="group" aria-label="Secuencia de la explicación">
      <button
        type="button"
        className="icon-button"
        onClick={() => onStep(line.at - 1)}
        disabled={line.at === 0}
        aria-label="Paso anterior de la secuencia"
      >
        ◀
      </button>
      <span className="line-moves">
        {lineSteps(line.startFen, line.sans).map((text, i) => (
          <button
            key={i}
            type="button"
            className="line-move"
            aria-current={line.at === i + 1 ? "step" : undefined}
            onClick={() => onStep(i + 1)}
          >
            <Moves text={text.label} color={text.color} />
          </button>
        ))}
      </span>
      <button
        type="button"
        className="icon-button"
        onClick={() => onStep(line.at + 1)}
        disabled={line.at === line.sans.length}
        aria-label="Paso siguiente de la secuencia"
      >
        ▶
      </button>
    </div>
  );
}

/** «¿Por qué?» and «Mejor»: the same two buttons under every board. */
export function BoardViews({
  shown,
  onChange,
  onStep,
  bestTitle = "Señala en el tablero la mejor jugada",
}: {
  shown: Shown | null; // null: no judged move on the board
  onChange: (view: View) => void;
  onStep: (at: number) => void; // moves of the explanation to show
  bestTitle?: string;
}) {
  const toggle = (view: View) => () => onChange(shown?.view === view ? "game" : view);
  return (
    <>
      <button
        type="button"
        className="button button-small button-secondary view-button"
        aria-pressed={shown?.view === "why"}
        disabled={!shown?.canWhy}
        onClick={toggle("why")}
        title={
          shown?.canWhy
            ? "Enseña en el tablero, paso a paso, por qué falla la jugada"
            : "Esta jugada no tiene un fallo que explicar"
        }
      >
        ¿Por qué?
      </button>
      <button
        type="button"
        className="button button-small button-secondary view-button"
        aria-pressed={shown?.view === "best"}
        disabled={!shown?.canBest}
        onClick={toggle("best")}
        title={
          shown?.canBest
            ? bestTitle
            : shown
              ? "Esta jugada ya es la mejor"
              : "Elige una jugada para ver cuál era la mejor"
        }
      >
        <MoveBadge badge="best" size={18} />
        Mejor
      </button>
      {shown?.line && <LineSteps line={shown.line} onStep={onStep} />}
    </>
  );
}
