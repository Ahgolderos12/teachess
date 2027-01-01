import { type CSSProperties, type ReactNode, useId, useState } from "react";

import { BEST_ARROW, type BoardArrow, MOTIF_COLORS, type MotifIcon } from "../marks";
import { type ArrowDesign, CLASSIC, options, type Part, resetTheme, setTheme, useTheme, useThemeChanged } from "../theme";
import { PieceShape } from "./Board";
import { ArrowSample, BoardArrows, MotifSeal } from "./BoardArrows";
import { MiniBoard } from "./MiniBoard";

// A tactic, the best move and an arrow of the player, a knight's.
const SAMPLE = "r1bqkbnr/ppp2ppp/2np4/1B2p3/4P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 0 4";
const ARROWS: BoardArrow[] = [
  { startSquare: "b5", endSquare: "e8", color: MOTIF_COLORS.pin, motif: "pin", via: "c6" },
  { startSquare: "d2", endSquare: "d4", color: BEST_ARROW },
  { startSquare: "b1", endSquare: "c3", color: "var(--arrow-own)" },
];
const SEAL: MotifIcon = { motif: "pin", square: "b5", targets: ["e8"] };

/** Colours of the page, board, pieces and arrows, with a board that shows them at once. */
export function ThemeSettings() {
  const changed = useThemeChanged();
  const [undo, setUndo] = useState<(() => void) | null>(null);
  return (
    <div className="card theme-settings">
      <div className="theme-sample">
        <div className="board-frame">
          <MiniBoard fen={SAMPLE} label="Muestra del tablero con lo que has elegido">
            <BoardArrows arrows={ARROWS} fen={SAMPLE} orientation="white" />
          </MiniBoard>
          <MotifSeal icon={SEAL} orientation="white" />
        </div>
        <p className="muted small">
          Así se verán todos los tableros. Lo que elijas se guarda solo en este dispositivo.
        </p>
        {changed ? (
          <button type="button" className="button button-secondary" onClick={() => setUndo(() => resetTheme())}>
            Volver al aspecto original
          </button>
        ) : undo ? (
          <p role="status">
            Aspecto original recuperado.{" "}
            <button type="button" className="link-button" onClick={undo}>
              Deshacer
            </button>
          </p>
        ) : (
          <p className="muted small">Este es el aspecto original de Teachess.</p>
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
        <Choices part="arrow" label="Diseño de las flechas">
          {(id) => (
            <span className="theme-arrow">
              <ArrowSample design={id as ArrowDesign} />
            </span>
          )}
        </Choices>
        <Choices part="best" label="Color de la mejor jugada">
          {() => <span className="theme-dot" style={{ background: "var(--arrow-best)" }} />}
        </Choices>
        <Choices part="own" label="Color de tus flechas">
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
