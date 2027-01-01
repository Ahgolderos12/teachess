import { type CSSProperties, type ReactNode, useId } from "react";

import { type BoardArrow } from "../marks";
import { CLASSIC, options, type Part, resetTheme, setTheme, useTheme, useThemeChanged } from "../theme";
import { PieceShape } from "./Board";
import { BoardArrows } from "./BoardArrows";
import { MiniBoard } from "./MiniBoard";

const SAMPLE = "r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3";
const ARROWS: BoardArrow[] = [
  { startSquare: "f1", endSquare: "b5", color: "var(--arrow-best)" },
  { startSquare: "d2", endSquare: "d4", color: "var(--arrow-own)" },
];

/** Colours of the page, board, pieces and arrows, with a board that shows them at once. */
export function ThemeSettings() {
  const changed = useThemeChanged();
  return (
    <div className="card theme-settings">
      <div className="theme-sample">
        <div className="board-frame">
          <MiniBoard fen={SAMPLE} label="Muestra del tablero con lo que has elegido" />
          <BoardArrows arrows={ARROWS} fen={SAMPLE} orientation="white" />
        </div>
        <p className="muted small">
          Así se verán todos los tableros. Lo que elijas se guarda solo en este dispositivo.
        </p>
        {changed && (
          <button type="button" className="button button-secondary button-small" onClick={resetTheme}>
            Volver a los colores de Teachess
          </button>
        )}
      </div>
      <div className="theme-choices">
        <Choices part="tone" label="Fondo">
          {() => <span className="theme-page" />}
        </Choices>
        <Choices part="board" label="Tablero">
          {() => <span className="theme-board" />}
        </Choices>
        <Choices part="pieces" label="Piezas">
          {(id) => (
            <span className="theme-pieces">
              {[true, false].map((white) => (
                <svg key={String(white)} viewBox="0 0 45 45">
                  <PieceShape type="N" white={white} classic={id === CLASSIC} />
                </svg>
              ))}
            </span>
          )}
        </Choices>
        <Choices part="best" label="Flecha de la mejor jugada">
          {() => <span className="theme-dot" style={{ background: "var(--arrow-best)" }} />}
        </Choices>
        <Choices part="own" label="Tus flechas">
          {() => <span className="theme-dot" style={{ background: "var(--arrow-own)" }} />}
        </Choices>
      </div>
    </div>
  );
}

/** The options of one part, each drawn with its own colours. */
function Choices({ part, label, children }: { part: Part; label: string; children: (id: string) => ReactNode }) {
  const name = useId();
  const chosen = useTheme(part);
  return (
    <fieldset className="theme-part">
      <legend>{label}</legend>
      {options(part).map((option) => (
        <label key={option.id} className="theme-option">
          <input
            type="radio"
            className="sr-only"
            name={name}
            checked={option.id === chosen}
            onChange={() => setTheme(part, option.id)}
          />
          <span className="theme-swatch" style={option.vars as CSSProperties}>
            {children(option.id)}
          </span>
          <span className="small">{option.name}</span>
        </label>
      ))}
    </fieldset>
  );
}
