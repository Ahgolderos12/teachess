import { Chess } from "chess.js";
import { type MutableRefObject, useEffect, useMemo, useRef, useState } from "react";
import type { Arrow } from "react-chessboard";

import { api } from "../api";
import { Board } from "./Board";
import { BoardViews } from "./BoardViews";
import { Alert, Loading } from "./common";
import { ExplanationText, Moves } from "./Moves";
import {
  TeacherTerminal,
  type TerminalSender,
  type TerminalState,
} from "./TeacherTerminal";
import { CLASS_LABELS, colorToMove, formatNumber, lineText, sideToMove, uciSquares } from "../format";
import { useAsync } from "../hooks";
import { BEST_ARROW, firstView, showMove, triedMove, type View } from "../marks";
import { useStatus } from "../status";
import type { MoveEvaluation, TeacherBoard } from "../types";

const BOARD_POLL_MS = 1_500;
const START_FEN = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";

const STATE_LABELS: Record<TerminalState, string> = {
  connecting: "Conectando con Claude Code…",
  open: "Clase en curso",
  ended: "Clase terminada",
  error: "No se pudo abrir la terminal",
};

/** The conversation with AI: Claude Code with the player's own subscription. */
export function ClaudeLesson() {
  const info = useAsync(() => api.teacher(), []);
  const [session, setSession] = useState(0);
  const [state, setState] = useState<TerminalState>("connecting");
  const sender = useRef<TerminalSender | null>(null);

  if (info.error) return <Alert kind="error">{info.error}</Alert>;
  if (!info.data) return <Loading />;
  const teacher = info.data;

  const embedded = teacher.available && teacher.token !== null;
  return (
    <div className="teacher-page">
      <div className="page-header">
        {embedded && (
          <div className="toolbar">
            <span className={`pill ${state === "open" ? "pill-ok" : state === "error" ? "pill-warn" : "pill-muted"}`}>
              {STATE_LABELS[state]}
            </span>
            <button type="button" className="button button-secondary" onClick={() => setSession((s) => s + 1)}>
              Nueva clase
            </button>
          </div>
        )}
      </div>
      <div className="teacher-layout">
        <BoardPanel sender={sender} canSend={embedded && state === "open"} manual={!embedded} />
        <div className="teacher-talk">
          {embedded ? (
            <TeacherTerminal token={teacher.token!} session={session} onState={setState} senderRef={sender} />
          ) : (
            <ManualLesson command={teacher.manual_command} reason={teacher.reason} />
          )}
          <p className="muted small">
            Tu profesor es Claude Code con tu suscripción: no gasta créditos de la API y en la clase
            trabaja con tus partidas y Stockfish.
          </p>
        </div>
      </div>
    </div>
  );
}

function ManualLesson({ command, reason }: { command: string; reason: string | null }) {
  const [copied, setCopied] = useState(false);
  const copy = () =>
    navigator.clipboard.writeText(command).then(
      () => setCopied(true),
      () => setCopied(false),
    );
  return (
    <>
      <h3>Empieza la clase en tres pasos</h3>
      <ol className="steps">
        <li>Abre una terminal en la carpeta de Teachess.</li>
        <li>
          Pega este comando:
          <div className="command">
            <code>{command}</code>
            <button type="button" className="button button-small" onClick={copy}>
              {copied ? "¡Copiado!" : "Copiar"}
            </button>
          </div>
        </li>
        <li>
          Deja esta página al lado: el tablero mostrará cada posición que te enseñe. Al mover una
          pieza se copia tu respuesta para pegarla en la terminal.
        </li>
      </ol>
      {reason && <p className="muted small">{reason}</p>}
    </>
  );
}

type BoardMode = "answer" | "analyze";

interface Line {
  fens: string[]; // positions after each move
  sans: string[];
  evals: (MoveEvaluation | null)[];
}

const EMPTY_LINE: Line = { fens: [], sans: [], evals: [] };

/**
 * The lesson's board: the last position the teacher showed with `show_position` (straight
 * from the tool, never from the model's text). The player can answer by moving a piece, or
 * analyse lines freely with Stockfish without bothering the teacher.
 */
function BoardPanel({
  sender,
  canSend,
  manual,
}: {
  sender: MutableRefObject<TerminalSender | null>;
  canSend: boolean;
  manual: boolean; // the lesson runs in the player's own terminal: answers are copied
}) {
  const [board, setBoard] = useState<TeacherBoard | null>(null);
  const [mode, setMode] = useState<BoardMode>("answer");
  const [line, setLine] = useState<Line>(EMPTY_LINE);
  const [view, setView] = useState<View | null>(null); // null: the first view of the last move
  const [sent, setSent] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const request = useRef(0);
  const shownAt = useRef<string | null>(null);
  const { status } = useStatus();

  useEffect(() => {
    let cancelled = false;
    const load = () =>
      api
        .teacherBoard()
        .then((next) => {
          if (cancelled) return;
          if (shownAt.current === (next?.updated_at ?? null)) return;
          shownAt.current = next?.updated_at ?? null;
          setBoard(next);
          setView(null);
          setLine(EMPTY_LINE); // a new position from the teacher replaces the local line
          setSent(null);
          setError(null);
        })
        .catch(() => undefined);
    load();
    const timer = window.setInterval(load, BOARD_POLL_MS);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, []);

  const baseFen = board?.fen ?? START_FEN;
  const currentFen = line.fens[line.fens.length - 1] ?? baseFen;
  const lastEval = line.evals[line.evals.length - 1] ?? null;
  const mover = colorToMove(line.fens[line.fens.length - 2] ?? baseFen); // of the last move
  const lastSan = line.sans[line.sans.length - 1];
  const previousFen = line.fens[line.fens.length - 2] ?? baseFen;
  // Only while analysing: in "answer" mode the teacher has the word.
  const shown = useMemo(() => {
    if (!lastEval || !lastSan) return null;
    const judged = triedMove(previousFen, lastSan, lastEval);
    return showMove(judged, view ?? firstView(judged.explanation));
  }, [previousFen, lastSan, lastEval, view]);
  const badge =
    lastEval && lastSan && shown?.position !== "line"
      ? {
          square: new Chess(previousFen).move(lastSan).to,
          badge: lastEval.badge,
        }
      : null;
  const answering = mode === "answer";
  const canMove =
    Boolean(board) &&
    (shown?.position ?? "after") === "after" && // other boards are only there to look at
    (answering ? (canSend || manual) && line.sans.length === 0 : Boolean(status?.stockfish));

  const arrows: Arrow[] = useMemo(() => {
    if (line.sans.length) return shown?.arrows ?? [];
    const squares = uciSquares(board?.arrow?.uci);
    return squares ? [{ startSquare: squares[0], endSquare: squares[1], color: BEST_ARROW }] : [];
  }, [board, line.sans.length, shown]);

  const reset = () => {
    request.current += 1;
    setView(null);
    setLine(EMPTY_LINE);
    setSent(null);
    setError(null);
  };

  const onPieceDrop = ({
    sourceSquare,
    targetSquare,
    piece,
  }: {
    sourceSquare: string;
    targetSquare: string | null;
    piece: { pieceType: string };
  }): boolean => {
    if (!canMove || !targetSquare) return false;
    const chess = new Chess(currentFen);
    const promotes = piece.pieceType[1] === "P" && /[18]$/.test(targetSquare);
    let played;
    try {
      played = chess.move({ from: sourceSquare, to: targetSquare, promotion: promotes ? "q" : undefined });
    } catch {
      return false; // illegal: the piece goes back
    }
    const index = line.sans.length;
    setView(null);
    setLine((l) => ({ fens: [...l.fens, chess.fen()], sans: [...l.sans, played.san], evals: [...l.evals, null] }));
    setError(null);
    if (answering) {
      const message = `Mi jugada en el tablero: ${played.san} (posición: ${currentFen})`;
      const san = played.san;
      if (manual) {
        navigator.clipboard.writeText(message).then(
          () => setSent(san),
          () => setError(`Copia y pega en la terminal: ${message}`),
        );
      } else if (sender.current?.(message)) setSent(san);
      else setError("La terminal no está conectada: escribe la jugada en ella.");
      return true;
    }
    const id = ++request.current;
    api
      .evaluateMove(currentFen, played.lan)
      .then((result) => {
        if (request.current !== id) return;
        setLine((l) => {
          const evals = [...l.evals];
          evals[index] = result;
          return { ...l, evals };
        });
      })
      .catch((err: unknown) => {
        if (request.current === id) setError(err instanceof Error ? err.message : String(err));
      });
    return true;
  };

  const undo = () => {
    request.current += 1;
    setView(null);
    setLine((l) => ({ fens: l.fens.slice(0, -1), sans: l.sans.slice(0, -1), evals: l.evals.slice(0, -1) }));
    setError(null);
  };

  return (
    <div>
      <div className="card-header">
        <h3>Tablero de la clase</h3>
        <div className="tabs" role="tablist" aria-label="Modo del tablero">
          {(["answer", "analyze"] as const).map((m) => (
            <button
              key={m}
              type="button"
              role="tab"
              aria-selected={mode === m}
              className={`tab tab-small ${mode === m ? "tab-active" : ""}`}
              onClick={() => {
                setMode(m);
                reset();
              }}
            >
              {m === "answer" ? "Responder" : "Analizar"}
            </button>
          ))}
        </div>
      </div>
      <div className="board">
        <Board
          badge={badge}
          options={{
            id: "teacher-board",
            position: shown?.fen ?? currentFen,
            boardOrientation: board?.orientation ?? "white",
            arrows,
            squareStyles: shown?.squareStyles ?? {},
            allowDragging: canMove,
            allowDrawingArrows: true,
            canDragPiece: ({ piece }) => piece.pieceType[0] === sideToMove(currentFen),
            onPieceDrop,
            animationDurationInMs: 200,
          }}
        />
      </div>
      <p className="board-caption">
        {board ? (
          <Moves
            text={`${board.caption || "Posición de la clase"}${board.arrow && !line.sans.length ? ` · flecha: ${board.arrow.san}` : ""}`}
            color={colorToMove(board.fen)}
          />
        ) : (
          "Aquí aparecerán las posiciones que te enseñe el profesor."
        )}
      </p>
      {board && (
        <div className="board-help small">
          {answering ? (
            sent ? (
              <p>
                {manual ? (
                  <>
                    Tu respuesta, <strong><Moves text={sent} color={colorToMove(baseFen)} /></strong>, está copiada: pégala en la terminal.
                  </>
                ) : (
                  <>
                    Has respondido <strong><Moves text={sent} color={colorToMove(baseFen)} /></strong>; el profesor la está mirando.
                  </>
                )}{" "}
                <button type="button" className="link-button" onClick={reset}>
                  Volver a la posición
                </button>
              </p>
            ) : (
              <p className="muted">
                Juegan {sideToMove(baseFen) === "w" ? "blancas" : "negras"}. Mueve una pieza para
                responder al profesor{canSend || manual ? "" : " (cuando la terminal esté conectada)"}.
              </p>
            )
          ) : (
            <>
              <p className="muted">
                Prueba jugadas de los dos bandos; Stockfish evalúa cada una. El profesor no ve esto.
              </p>
              {line.sans.length > 0 && (
                <>
                  <p className="mono"><Moves text={lineText(baseFen, line.sans)} /></p>
                  {lastEval ? (
                    <p>
                      <strong><Moves text={lastEval.move} color={mover} /></strong>: {lastEval.eval_after}
                      {lastEval.is_best ? (
                        " · la mejor jugada"
                      ) : (
                        <>
                          {" "}
                          · mejor era <Moves text={lastEval.best_move ?? "—"} color={mover} />
                        </>
                      )}
                      {lastEval.classification !== "ok" &&
                        ` · ${CLASS_LABELS[lastEval.classification]} (−${formatNumber(lastEval.win_loss_pct)} %)`}
                      {lastEval.explanation && (
                        <>
                          {" "}
                          · <ExplanationText explanation={lastEval.explanation} mover={mover} />
                        </>
                      )}
                    </p>
                  ) : (
                    !error && <p className="muted">Stockfish está pensando…</p>
                  )}
                  {shown && (shown.canWhy || shown.canBest) && (
                    <div className="board-views">
                      <BoardViews shown={shown} onChange={setView} />
                      {shown.path && <span className="muted">En el tablero, tras <Moves text={shown.path} /></span>}
                    </div>
                  )}
                  <p>
                    <button type="button" className="link-button" onClick={undo}>
                      Deshacer
                    </button>{" "}
                    ·{" "}
                    <button type="button" className="link-button" onClick={reset}>
                      Volver a la posición de la clase
                    </button>
                  </p>
                </>
              )}
              {!status?.stockfish && <p className="muted">Stockfish no está configurado.</p>}
            </>
          )}
          {error && <p className="error-text">{error}</p>}
        </div>
      )}
    </div>
  );
}
