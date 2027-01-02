import { useSyncExternalStore } from "react";

import { lineSteps } from "../format";
import type { Shown, ShownLine, View } from "../marks";
import { isMuted, onMutedChange, setMuted } from "../sound";
import { MoveBadge } from "./MoveBadge";
import { Moves } from "./Moves";
import { StepIcon } from "./StepIcon";

/** The moves of an explanation: the board follows them one by one or jumps to any of them. */
export function LineSteps({ line, onStep }: { line: ShownLine; onStep: (at: number) => void }) {
  return (
    <div className="line-steps" role="group" aria-label="Secuencia de la explicación">
      <button
        type="button"
        className="icon-button"
        onClick={() => onStep(line.at - 1)}
        disabled={line.at === 0}
        aria-label="Paso anterior de la secuencia"
      >
        <StepIcon to="previous" />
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
        <StepIcon to="next" />
      </button>
    </div>
  );
}

/** Turns the sound of every board on or off. */
export function useSoundAction() {
  const muted = useSyncExternalStore(onMutedChange, isMuted);
  return {
    label: muted ? "Activar el sonido de las jugadas" : "Silenciar las jugadas",
    onClick: () => setMuted(!muted),
    icon: (
      <svg className="arrow-icon" viewBox="0 0 16 16" aria-hidden="true">
        <path d={`M2 6v4h2.5L8 13V3L4.5 6z${muted ? "M11 6l4 4M15 6l-4 4" : "M11 5.8a3.4 3.4 0 0 1 0 4.4M13 3.6a6.4 6.4 0 0 1 0 8.8"}`} />
      </svg>
    ),
  };
}

function SoundButton() {
  const muted = useSyncExternalStore(onMutedChange, isMuted);
  return (
    <button
      type="button"
      className="icon-button"
      aria-label={muted ? "Activar el sonido de las jugadas" : "Silenciar las jugadas"}
      title={muted ? "Activar el sonido de las jugadas" : "Silenciar las jugadas"}
      onClick={() => setMuted(!muted)}
    >
      <svg className="arrow-icon" viewBox="0 0 16 16" aria-hidden="true">
        <path d={`M2 6v4h2.5L8 13V3L4.5 6z${muted ? "M11 6l4 4M15 6l-4 4" : "M11 5.8a3.4 3.4 0 0 1 0 4.4M13 3.6a6.4 6.4 0 0 1 0 8.8"}`} />
      </svg>
    </button>
  );
}

/** «¿Por qué?» and «Mejor»: the same two buttons under every board. */
export function BoardViews({
  shown,
  onChange,
  onStep,
  bestTitle = "Señala en el tablero la mejor jugada",
  compact = false,
}: {
  shown: Shown | null; // null: no judged move on the board
  onChange: (view: View) => void;
  onStep: (at: number) => void; // moves of the explanation to show
  bestTitle?: string;
  compact?: boolean; // in the bar of a phone: only «Mejor»; errors draw themselves and sound is in its menu
}) {
  const toggle = (view: View) => () => onChange(shown?.view === view ? "game" : view);
  return (
    <>
      {!compact && (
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
      )}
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
        <span>Mejor</span>
      </button>
      {!compact && <SoundButton />}
      {shown?.line && !compact && <LineSteps line={shown.line} onStep={onStep} />}
    </>
  );
}
