import { type CSSProperties, useEffect, useMemo, useRef, useState } from "react";
import { Chessboard, ChessboardProvider, SparePiece } from "react-chessboard";

import { api } from "../api";
import { EMPTY_BOARD, movePiece, parseSetup, possibleCastling, possiblePassant, put, type Setup, toFen } from "../editor";
import { readFen, START_FEN } from "../freeBoard";
import type { Color } from "../types";
import { LOOK, SELECTED } from "./Board";

const TYPES = ["K", "Q", "R", "B", "N", "P"];
const NAMES: Record<string, string> = {
  K: "Rey",
  Q: "Dama",
  R: "Torre",
  B: "Alfil",
  N: "Caballo",
  P: "Peón",
};
const ERASE = "erase";
const CHECK_DELAY_MS = 150;

/** "wK", as the board calls it, and "K" or "k", as a FEN does. */
const codeOf = (piece: string) => `${piece === piece.toUpperCase() ? "w" : "b"}${piece.toUpperCase()}`;
const pieceOf = (code: string) => (code[0] === "w" ? code[1]! : code[1]!.toLowerCase());

/** Sets up any position, by dragging the pieces or choosing one and pressing the squares. */
export function PositionEditor({
  fen: initial,
  orientation,
  onFlip,
  onDone,
  onCancel,
}: {
  fen: string;
  orientation: Color;
  onFlip: () => void;
  onDone: (fen: string) => void;
  onCancel: () => void;
}) {
  const [setup, setSetup] = useState<Setup>(() => parseSetup(initial));
  const [tool, setTool] = useState<string | null>(null); // a piece, to erase, or null: to move them
  const [picked, setPicked] = useState<string | null>(null);
  const [text, setText] = useState<string | null>(null); // the FEN being written, until it is one
  const dragged = useRef(false); // since the finger touched the screen
  const fen = toFen(setup);
  const problems = useProblems(fen);
  const { pieces, turn } = setup;

  const change = (next: Partial<Setup>) => {
    setText(null);
    setPicked(null);
    setSetup((s) => ({ ...s, ...next }));
  };
  const load = (next: string) => change(parseSetup(next));
  const choose = (next: string) => {
    setPicked(null);
    setTool((was) => (was === next ? null : next));
  };

  const press = (square: string) => {
    const here = pieces[square];
    if (tool === ERASE) change({ pieces: put(pieces, square, null) });
    else if (tool) change({ pieces: put(pieces, square, here === tool ? null : tool) });
    else if (picked) change({ pieces: movePiece(pieces, picked, square) });
    else if (here) setPicked(square);
  };

  const position = useMemo(
    () => Object.fromEntries(Object.entries(pieces).map(([square, piece]) => [square, { pieceType: codeOf(piece) }])),
    [pieces],
  );
  const squareStyles: Record<string, CSSProperties> = picked ? { [picked]: SELECTED } : {};

  const palette = (color: Color) => (
    <div className="palette" role="group" aria-label={color === "white" ? "Piezas blancas" : "Piezas negras"}>
      {TYPES.map((type) => {
        const piece = color === "white" ? type : type.toLowerCase();
        const name = `${NAMES[type]} ${color === "white" ? "blanco" : "negro"}`.replace(
          /^(Dama|Torre) (blanc|negr)o/,
          "$1 $2a",
        );
        return (
          <button
            key={type}
            type="button"
            className="palette-piece"
            aria-pressed={tool === piece}
            aria-label={name}
            title={name}
            onClick={() => choose(piece)}
            // The board keeps the click of a finger to itself: it may be the start of a drag.
            onTouchStart={() => (dragged.current = false)}
            onTouchEnd={(e) => {
              e.preventDefault();
              if (!dragged.current) choose(piece);
            }}
          >
            <SparePiece pieceType={codeOf(piece)} />
          </button>
        );
      })}
    </div>
  );

  const castling = possibleCastling(pieces);
  const passant = possiblePassant(pieces, turn);
  const castle = (right: string, label: string) => (
    <label className="checkbox">
      <input
        type="checkbox"
        checked={castling.includes(right) && setup.castling.includes(right)}
        disabled={!castling.includes(right)}
        onChange={(e) =>
          change({
            castling: e.target.checked ? setup.castling + right : setup.castling.replace(right, ""),
          })
        }
      />
      {label}
    </label>
  );

  return (
    <div className="game-layout">
      <div className="board-column editor-board">
        <ChessboardProvider
          options={{
            ...LOOK,
            id: "teachess-editor",
            position,
            boardOrientation: orientation,
            squareStyles,
            animationDurationInMs: 0,
            allowDrawingArrows: false,
            allowDragging: true,
            allowDragOffBoard: true,
            dragActivationDistance: 4, // less is a press
            onPieceDrag: () => (dragged.current = true),
            onPieceDrop: ({ piece, sourceSquare, targetSquare }) => {
              if (sourceSquare === targetSquare) return false; // a press: `onSquareClick` has it
              if (piece.isSparePiece) {
                if (!targetSquare) return false;
                change({ pieces: put(pieces, targetSquare, pieceOf(piece.pieceType)) });
              } else {
                change({ pieces: targetSquare ? movePiece(pieces, sourceSquare, targetSquare) : put(pieces, sourceSquare, null) });
              }
              return true;
            },
            onSquareClick: ({ square }) => press(square),
            onSquareRightClick: ({ square }) => change({ pieces: put(pieces, square, null) }),
          }}
        >
          {palette(orientation === "white" ? "black" : "white")}
          <div className="board board-frame">
            <Chessboard />
          </div>
          {palette(orientation)}
        </ChessboardProvider>
        <div className="board-controls">
          <button
            type="button"
            className="button button-small button-secondary view-button"
            aria-pressed={tool === ERASE}
            onClick={() => choose(ERASE)}
          >
            Borrar piezas
          </button>
          <button type="button" className="button button-small button-secondary" onClick={() => load(START_FEN)}>
            Posición inicial
          </button>
          <button
            type="button"
            className="button button-small button-secondary"
            onClick={() => change({ pieces: EMPTY_BOARD, castling: "", passant: "-", number: "1" })}
          >
            Solo los reyes
          </button>
          <button type="button" className="icon-button" onClick={onFlip} aria-label="Girar el tablero" title="Girar el tablero">
            ⇅
          </button>
        </div>
      </div>

      <div className="editor-options">
        <p className="muted" aria-live="polite">
          {tool === ERASE
            ? "Pulsa las piezas que quieras quitar."
            : tool
              ? "Pulsa las casillas donde quieras ponerla. Vuelve a pulsar la pieza elegida para soltarla."
              : "Arrastra las piezas, o elige una y pulsa dónde va. Para quitar una, sácala del tablero."}
        </p>
        <fieldset>
          <legend>Le toca mover a</legend>
          <div className="tabs">
            {(["white", "black"] as const).map((color) => (
              <button
                key={color}
                type="button"
                className={`tab ${turn === color ? "tab-active" : ""}`}
                aria-pressed={turn === color}
                onClick={() => change({ turn: color })}
              >
                {color === "white" ? "Blancas" : "Negras"}
              </button>
            ))}
          </div>
        </fieldset>
        <fieldset>
          <legend>Enroques que quedan</legend>
          <div className="editor-castling">
            <span>Blancas</span>
            {castle("K", "Corto")}
            {castle("Q", "Largo")}
            <span>Negras</span>
            {castle("k", "Corto")}
            {castle("q", "Largo")}
          </div>
        </fieldset>
        {passant.length > 0 && (
          <label className="field">
            Captura al paso
            <select
              value={passant.includes(setup.passant) ? setup.passant : "-"}
              onChange={(e) => change({ passant: e.target.value })}
            >
              <option value="-">No</option>
              {passant.map((square) => (
                <option key={square} value={square}>
                  En {square}
                </option>
              ))}
            </select>
          </label>
        )}
        <label className="field">
          FEN
          <input
            value={text ?? fen}
            spellCheck={false}
            autoComplete="off"
            onChange={(e) => {
              const given = readFen(e.target.value);
              if (given) load(given);
              else setText(e.target.value);
            }}
            onBlur={() => setText(null)}
          />
        </label>
        <div className="editor-done">
          {problems && problems.length > 0 && (
            <ul className="error-text" role="alert">
              {problems.map((problem) => (
                <li key={problem}>{problem}</li>
              ))}
            </ul>
          )}
          <div className="toolbar">
            <button type="button" className="button" disabled={problems?.length !== 0} onClick={() => onDone(fen)}>
              Analizar esta posición
            </button>
            <button type="button" className="button button-secondary" onClick={onCancel}>
              Cancelar
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

/** What python-chess finds wrong in the position; null while it has not answered. */
function useProblems(fen: string): string[] | null {
  const [known, setKnown] = useState<{ fen: string; problems: string[] } | null>(null);
  useEffect(() => {
    let current = true;
    const timer = window.setTimeout(() => {
      api
        .checkPosition(fen)
        .catch((err: unknown) => [err instanceof Error ? err.message : String(err)])
        .then((problems) => current && setKnown({ fen, problems }));
    }, CHECK_DELAY_MS);
    return () => {
      current = false;
      window.clearTimeout(timer);
    };
  }, [fen]);
  return known?.fen === fen ? known.problems : null;
}
