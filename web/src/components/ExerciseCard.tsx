import { Chess } from "chess.js";
import { type CSSProperties, useMemo, useRef, useState } from "react";
import type { Arrow } from "react-chessboard";
import { Link } from "react-router-dom";

import { api } from "../api";
import { formatDay, sideToMove, standing, uciSquares } from "../format";
import { BEST_ARROW, drawAnswer, PLAYED_ARROW } from "../marks";
import { useStatus } from "../status";
import type { Exercise, ExerciseAnswer, MoveEvaluation } from "../types";
import { Board } from "./Board";
import { LevelTag } from "./LevelTag";

const SELECTED: CSSProperties = { boxShadow: "inset 0 0 0 4px #f5c944" };
const TARGET: CSSProperties = {
  backgroundImage: "radial-gradient(circle, rgba(23, 32, 28, 0.35) 18%, transparent 20%)",
};

interface Attempt {
  san: string;
  uci: string;
  fen: string;
  result: MoveEvaluation | null; // null while Stockfish checks the move
}

/**
 * One of the player's own mistakes to solve again. The server judges each answer with
 * Stockfish and remembers the first one of the day.
 */
export function ExerciseCard({
  exercise,
  position,
  onAnswered,
  onNext,
}: {
  exercise: Exercise;
  position: string; // "Ejercicio 3 de 10"
  onAnswered: (answer: ExerciseAnswer) => void;
  onNext: () => void;
}) {
  const { status } = useStatus();
  const [attempt, setAttempt] = useState<Attempt | null>(null);
  const [solutionShown, setSolutionShown] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [nextReview, setNextReview] = useState<string | null>(null);
  const request = useRef(0);

  const result = attempt?.result ?? null;
  const solved = result !== null && (result.is_best || result.classification === "ok");
  const finished = solved || solutionShown;
  const canMove = Boolean(status?.stockfish) && !attempt && !solutionShown;
  const turn = sideToMove(exercise.fen);

  const reset = () => {
    request.current += 1;
    setAttempt(null);
    setSolutionShown(false);
    setSelected(null);
    setError(null);
  };

  const remember = (answer: ExerciseAnswer) => {
    setNextReview(answer.next_review);
    onAnswered(answer);
  };

  const showSolution = () => {
    reset();
    setSolutionShown(true);
    api
      .answerExercise(exercise.game_id, exercise.ply, null)
      .then(remember)
      .catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)));
  };

  /** Plays the move and asks Stockfish; false if it is illegal. */
  const play = (from: string, to: string | null): boolean => {
    if (!canMove || !to) return false;
    const chess = new Chess(exercise.fen);
    let played;
    try {
      played = chess.move({ from, to, promotion: "q" }); // ignored unless a pawn promotes
    } catch {
      return false;
    }
    const id = ++request.current;
    setSelected(null);
    setError(null);
    setAttempt({ san: played.san, uci: played.lan, fen: chess.fen(), result: null });
    api
      .answerExercise(exercise.game_id, exercise.ply, played.lan)
      .then((answer) => {
        remember(answer);
        if (request.current === id) setAttempt((a) => a && { ...a, result: answer.evaluation });
      })
      .catch((err: unknown) => {
        if (request.current !== id) return;
        setAttempt(null);
        setError(err instanceof Error ? err.message : String(err));
      });
    return true;
  };

  /** Click (or tap) a piece and then its destination, as an alternative to dragging. */
  const onSquareClick = ({ piece, square }: { piece: { pieceType: string } | null; square: string }) => {
    if (!canMove) return;
    if (piece?.pieceType[0] === turn) setSelected(square === selected ? null : square);
    else if (selected && !play(selected, square)) setSelected(null);
  };

  // Why the answer fails, drawn on the board it leads to.
  const drawing = useMemo(() => (solved ? null : drawAnswer(result?.explanation)), [solved, result]);

  const squareStyles = useMemo(() => {
    if (drawing) return drawing.squareStyles;
    if (!selected) return {};
    const moves = new Chess(exercise.fen).moves({ verbose: true }).filter((m) => m.from === selected);
    return { [selected]: SELECTED, ...Object.fromEntries(moves.map((m) => [m.to, TARGET])) };
  }, [exercise.fen, selected, drawing]);

  const arrows = useMemo<Arrow[]>(() => {
    if (!solutionShown) return drawing?.arrows ?? [];
    return [
      { squares: uciSquares(exercise.best_uci), color: BEST_ARROW },
      { squares: uciSquares(exercise.played_uci), color: PLAYED_ARROW },
    ].flatMap(({ squares, color }) =>
      squares ? [{ startSquare: squares[0], endSquare: squares[1], color }] : [],
    );
  }, [exercise, solutionShown, drawing]);

  return (
    <section className="exercise">
      <div className="exercise-board">
        <Board
          badge={attempt?.result && { square: uciSquares(attempt.uci)![1], badge: attempt.result.badge }}
          options={{
            id: "exercise-board",
            position: attempt?.fen ?? exercise.fen,
            boardOrientation: exercise.color,
            arrows,
            squareStyles,
            allowDragging: canMove,
            allowDrawingArrows: false,
            canDragPiece: ({ piece }) => piece.pieceType[0] === turn,
            onPieceDrop: ({ sourceSquare, targetSquare }) => play(sourceSquare, targetSquare),
            onSquareClick,
            animationDurationInMs: 180,
          }}
        />
      </div>
      <div className="exercise-text">
        <div className="exercise-kicker">
          {position} · {exercise.review ? "Repaso: ya la fallaste" : "Tu error"} contra{" "}
          {exercise.opponent} <LevelTag level={exercise.level} />
        </div>
        <h1>
          Juegan {exercise.color === "white" ? "blancas" : "negras"}.
          <br />
          ¿Qué harías?
        </h1>
        <div className="exercise-feedback" aria-live="polite">
          <Feedback exercise={exercise} attempt={attempt} solutionShown={solutionShown} error={error} />
          {finished && nextReview && (
            <p className="muted">La repasarás el {formatDay(nextReview)}.</p>
          )}
        </div>
        <div className="exercise-actions">
          {finished ? (
            <>
              <button type="button" className="button" onClick={onNext}>
                Siguiente
              </button>
              <Link
                className="button button-secondary"
                to={`/games/${exercise.game_id}?ply=${exercise.ply}`}
              >
                Ver la partida
              </Link>
              <button type="button" className="button button-secondary" onClick={reset}>
                Repetir
              </button>
            </>
          ) : (
            <>
              {result && (
                <button type="button" className="button" onClick={reset}>
                  Probar otra
                </button>
              )}
              <button
                type="button"
                className={`button ${result ? "button-secondary" : ""}`}
                onClick={showSolution}
              >
                Ver la solución
              </button>
            </>
          )}
        </div>
      </div>
    </section>
  );
}

function Feedback({
  exercise,
  attempt,
  solutionShown,
  error,
}: {
  exercise: Exercise;
  attempt: Attempt | null;
  solutionShown: boolean;
  error: string | null;
}) {
  const { status } = useStatus();
  if (error) return <p className="error-text">{error}</p>;
  const inGame = (
    <>
      En la partida jugaste <strong className="move-bad">{exercise.played_san}</strong> y tu
      probabilidad de ganar bajó del {Math.round(exercise.win_before)} al{" "}
      {Math.round(exercise.win_after)} %.{exercise.explanation && ` ${exercise.explanation.text}`}
    </>
  );
  if (solutionShown) {
    return (
      <p>
        <strong>{exercise.best_san}</strong> era lo mejor. {inGame}
        {exercise.best_line && <> La idea: {exercise.best_line}</>}
      </p>
    );
  }
  if (attempt && !attempt.result) return <p>Stockfish está mirando {attempt.san}…</p>;
  if (attempt?.result) {
    const { result, san, uci } = attempt;
    if (result.is_best) {
      return (
        <p>
          <strong>¡Eso es! {san}</strong> es la mejor jugada. {inGame}
        </p>
      );
    }
    if (result.classification === "ok") {
      return (
        <p>
          <strong>Buena jugada: {san}.</strong> Stockfish prefiere {exercise.best_san}, pero la tuya
          también vale. {inGame}
        </p>
      );
    }
    return (
      <p>
        <strong className="move-bad">{san}</strong>{" "}
        {uci === exercise.played_uci ? "es justo lo que jugaste en la partida" : "no es la mejor"}: te
        cuesta {Math.round(result.win_loss_pct)} puntos de probabilidad de ganar.{" "}
        {result.explanation && !result.explanation.reveals_best
          ? result.explanation.text
          : "Hay algo mejor: mira jaques, capturas y amenazas."}
      </p>
    );
  }
  return (
    <p>
      Hasta aquí {standing(exercise.win_before)}.{" "}
      {status?.stockfish === false
        ? "Piensa tu jugada y mira la solución."
        : "Mueve la pieza que jugarías ahora."}
    </p>
  );
}
