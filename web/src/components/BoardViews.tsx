import type { Shown, View } from "../marks";
import { MoveBadge } from "./MoveBadge";

/** «¿Por qué?» and «Mejor»: the same two buttons under every board. */
export function BoardViews({
  shown,
  onChange,
  hideBest = false,
}: {
  shown: Shown | null; // null: no judged move on the board
  onChange: (view: View) => void;
  hideBest?: boolean; // it would give an exercise away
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
            ? "Dibuja en el tablero por qué falla la jugada"
            : "Esta jugada no tiene un fallo concreto que dibujar"
        }
      >
        ¿Por qué?
      </button>
      {!hideBest && (
        <button
          type="button"
          className="button button-small button-secondary view-button"
          aria-pressed={shown?.view === "best"}
          disabled={!shown?.canBest}
          onClick={toggle("best")}
          title={
            shown?.canBest
              ? "Señala en el tablero la mejor jugada"
              : shown
                ? "Esta jugada ya es la mejor"
                : "Elige una jugada para ver cuál era la mejor"
          }
        >
          <MoveBadge badge="best" size={18} />
          Mejor
        </button>
      )}
    </>
  );
}
