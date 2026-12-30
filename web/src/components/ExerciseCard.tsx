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
import { ExplanationText, Moves } from "./Moves";
import { ThoughtForm } from "./ThoughtForm";

const SELECTED: CSSProperties = { boxShadow: "inset 0 0 0 4px #fccb43" };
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
  onThought,
}: {
  exercise: Exercise;
  position: string; // "Ejercicio 3 de 10"
  onAnswered: (answer: ExerciseAnswer) => void;
  onNext: () => void;
  onThought?: (text: string) => void;
}) {
  const { status } = useStatus();
  const [thought, setThought] = useState(exercise.thought);
  const [thinking, setThinking] = useState(exercise.thought === null); // first step: ask why
  const [attempt, setAttempt] = useState<Attempt | null>(null);
  const [solutionShown, setSolutionShown] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [nextReview, setNextReview] = useState<string | null>(null);
  const request = useRef(0);

  const result = attempt?.result ?? null;
  const solved = result !== null && (result.is_best || result.classification === "ok");
  const finished = solved || solutionShown;
  const canMove = Boolean(status?.stockfish) && !thinking && !attempt && !solutionShown;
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
    const played = { squares: uciSquares(exercise.played_uci), color: PLAYED_ARROW };
    const best = { squares: uciSquares(exercise.best_uci), color: BEST_ARROW };
    if (!solutionShown && !thinking) return drawing?.arrows ?? [];
    return (thinking ? [played] : [best, played]).flatMap(({ squares, color }) =>
      squares ? [{ startSquare: squares[0], endSquare: squares[1], color }] : [],
    );
  }, [exercise, thinking, solutionShown, drawing]);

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
        {thinking ? (
          <>
            <h1>
              Aquí jugaste <Moves text={exercise.played_san} color={exercise.color} />.
              <br />
              ¿Qué estabas pensando?
            </h1>
            <ThoughtForm
              gameId={exercise.game_id}
              ply={exercise.ply}
              label="Guardar y buscar la jugada"
              onSaved={(text) => {
                setThought(text);
                setThinking(false);
                onThought?.(text);
              }}
            >
              <button type="button" className="link-button" onClick={() => setThinking(false)}>
                Pasar a la jugada
              </button>
            </ThoughtForm>
          </>
        ) : (
          <>
            <h1>
              {solved
                ? "¡Bien visto!"
                : solutionShown
                  ? "Esto era lo que faltaba"
                  : thought
                    ? "Ahora sí: ¿qué jugarías?"
                    : "¿Qué jugarías?"}
            </h1>
            {thought && !finished && (
              <p className="thought-echo">
                Tu idea era: «{thought}».
              </p>
            )}
            <div className="exercise-feedback" aria-live="polite">
              <Feedback exercise={exercise} attempt={attempt} solutionShown={solutionShown} error={error} />
              {finished && <Lesson exercise={exercise} thought={thought} />}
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
            {finished && thought && (
              <Link to="/teacher#memoria">Lo he apuntado en lo que recuerdo de ti</Link>
            )}
          </>
        )}
      </div>
    </section>
  );
}

/** The point of the exercise: the player's idea next to what it missed. */
function Lesson({ exercise, thought }: { exercise: Exercise; thought: string | null }) {
  return (
    <dl className="lesson">
      {thought && (
        <div>
          <dt>Tu idea</dt>
          <dd>{thought}</dd>
        </div>
      )}
      {exercise.explanation && (
        <div>
          <dt>Faltó ver</dt>
          <dd>
            <ExplanationText explanation={exercise.explanation} mover={exercise.color} />
          </dd>
        </div>
      )}
      <div>
        <dt>Lo mejor</dt>
        <dd>
          <Moves text={exercise.best_line || exercise.best_san} color={exercise.color} />
        </dd>
      </div>
    </dl>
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
  const own = (san: string) => <Moves text={san} color={exercise.color} />;
  if (error) return <p className="error-text">{error}</p>;
  const inGame = (
    <>
      En la partida jugaste <strong className="move-bad">{own(exercise.played_san)}</strong> y tu
      probabilidad de ganar bajó del {Math.round(exercise.win_before)} al{" "}
      {Math.round(exercise.win_after)} %.
    </>
  );
  if (solutionShown) {
    return (
      <p>
        <strong>{own(exercise.best_san)}</strong> era lo mejor. {inGame}
      </p>
    );
  }
  if (attempt && !attempt.result) return <p>Stockfish está mirando {own(attempt.san)}…</p>;
  if (attempt?.result) {
    const { result, san, uci } = attempt;
    if (result.is_best) {
      return (
        <p>
          <strong>¡Eso es! {own(san)}</strong> es la mejor jugada. {inGame}
        </p>
      );
    }
    if (result.classification === "ok") {
      return (
        <p>
          <strong>Buena jugada: {own(san)}.</strong> Stockfish prefiere {own(exercise.best_san)}, pero la tuya
          también vale. {inGame}
        </p>
      );
    }
    return (
      <p>
        <strong className="move-bad">{own(san)}</strong>{" "}
        {uci === exercise.played_uci ? "es justo lo que jugaste en la partida" : "no es la mejor"}: te
        cuesta {Math.round(result.win_loss_pct)} puntos de probabilidad de ganar.{" "}
        {result.explanation && !result.explanation.reveals_best ? (
          <ExplanationText explanation={result.explanation} mover={exercise.color} />
        ) : (
          "Hay algo mejor: mira jaques, capturas y amenazas."
        )}
      </p>
    );
  }
  return (
    <p>
      Juegan {exercise.color === "white" ? "blancas" : "negras"} y hasta aquí{" "}
      {standing(exercise.win_before)}.{" "}
      {status?.stockfish === false
        ? "Piensa tu jugada y mira la solución."
        : "Mueve la pieza que jugarías ahora."}
    </p>
  );
}
