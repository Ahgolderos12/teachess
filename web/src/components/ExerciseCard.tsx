import { Chess } from "chess.js";
import { type CSSProperties, useMemo, useRef, useState } from "react";
import type { Arrow } from "react-chessboard";
import { Link } from "react-router-dom";

import { api } from "../api";
import { refreshCached } from "../cache";
import { formatDay, sideToMove, standing, uciSquares } from "../format";
import { firstView, type JudgedMove, PLAYED_ARROW, showMove, triedMove, type View } from "../marks";
import { useStatus } from "../status";
import { useTeacherExercise } from "../teacher";
import type { Exercise, ExerciseAnswer, MoveEvaluation } from "../types";
import { Board } from "./Board";
import { BoardViews } from "./BoardViews";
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
  const [view, setView] = useState<View | null>(null); // null: the first one of each step
  const [error, setError] = useState<string | null>(null);
  const [nextReview, setNextReview] = useState<string | null>(null);
  const request = useRef(0);

  const result = attempt?.result ?? null;
  const solved = result !== null && (result.is_best || result.classification === "ok");
  const finished = solved || solutionShown;
  useTeacherExercise(exercise.game_id, exercise.ply, !finished);
  const turn = sideToMove(exercise.fen);

  // The board explains the answer just given or, before and after it, the mistake of the game.
  const shown = useMemo(() => {
    if (attempt && !solved) {
      if (!attempt.result) return null;
      const tried = triedMove(exercise.fen, attempt.san, attempt.result);
      // A reason that names the best move waits for the solution, like in the text.
      const explanation = tried.explanation?.reveals_best ? null : tried.explanation;
      return showMove({ ...tried, explanation }, view ?? firstView(explanation));
    }
    // The board keeps the answer, with what it creates.
    const created = attempt?.result?.created;
    return showMove({ ...gameMistake(exercise), created }, view ?? (solutionShown ? "best" : "game"));
  }, [exercise, attempt, solved, solutionShown, view]);
  const explaining = shown !== null && shown.view !== "game";
  const canMove =
    Boolean(status?.stockfish) && !thinking && !attempt && !solutionShown && !explaining;

  const reset = () => {
    request.current += 1;
    setView(null);
    setAttempt(null);
    setSolutionShown(false);
    setSelected(null);
    setError(null);
  };

  const startSolving = () => {
    setView(null); // back to the position to solve
    setThinking(false);
  };

  const remember = (answer: ExerciseAnswer) => {
    setNextReview(answer.next_review);
    refreshCached("today:"); // coming back to Hoy must not offer it again
    onAnswered(answer);
  };

  const showSolution = (first: View = "best") => {
    reset();
    setView(first);
    setThinking(false);
    setSolutionShown(true);
    api
      .answerExercise(exercise.game_id, exercise.ply, null)
      .then(remember)
      .catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)));
  };

  /** Before solving, a view that gives the best move away counts as seeing the solution. */
  const changeView = (next: View) => {
    const reveals = next === "best" || (next === "why" && !attempt && exercise.explanation?.reveals_best);
    if (!finished && reveals) showSolution(next);
    else {
      setSelected(null);
      setView(next);
    }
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
    setView(null);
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

  const squareStyles = useMemo(() => {
    if (explaining) return shown.squareStyles;
    if (!selected) return shown?.squareStyles ?? {};
    const moves = new Chess(exercise.fen).moves({ verbose: true }).filter((m) => m.from === selected);
    return { [selected]: SELECTED, ...Object.fromEntries(moves.map((m) => [m.to, TARGET])) };
  }, [exercise.fen, selected, explaining, shown]);

  const arrows = useMemo<Arrow[]>(() => {
    if (!thinking || explaining) return shown?.arrows ?? [];
    const played = uciSquares(exercise.played_uci);
    return played ? [{ startSquare: played[0], endSquare: played[1], color: PLAYED_ARROW }] : [];
  }, [exercise.played_uci, thinking, explaining, shown]);

  // The badge judges the answer, so it leaves with the board of the answer.
  const badgeFits = finished ? !explaining : shown?.position !== "line";

  return (
    <section className="exercise">
      <div className="exercise-board">
        <Board
          badge={badgeFits && attempt?.result ? { square: uciSquares(attempt.uci)![1], badge: attempt.result.badge } : null}
          options={{
            id: "exercise-board",
            position: explaining ? shown.fen : (attempt?.fen ?? exercise.fen),
            boardOrientation: exercise.color,
            arrows,
            squareStyles,
            allowDragging: canMove,
            canDragPiece: ({ piece }) => piece.pieceType[0] === turn,
            onPieceDrop: ({ sourceSquare, targetSquare }) => play(sourceSquare, targetSquare),
            onSquareClick,
            animationDurationInMs: 180,
          }}
        />
        <div className="board-views">
          <BoardViews
            shown={shown}
            onChange={changeView}
            bestTitle={finished ? undefined : "Enseña la mejor jugada y da el ejercicio por visto"}
          />
          {shown?.view === "why" && shown.position !== "before" && (!attempt || solved || shown.path) && (
            <span className="muted">
              En el tablero, tras{" "}
              <Moves text={shown.path || exercise.played_san} color={exercise.color} />
            </span>
          )}
        </div>
        {!finished && !attempt && shown?.view === "why" && exercise.explanation && (
          <p className="board-reason">
            <ExplanationText explanation={exercise.explanation} mover={exercise.color} />
          </p>
        )}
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
                startSolving();
                onThought?.(text);
              }}
            >
              <button type="button" className="link-button" onClick={startSolving}>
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
                    onClick={() => showSolution()}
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

/** The move of the game that the exercise comes from. */
function gameMistake(exercise: Exercise): JudgedMove {
  return {
    fenBefore: exercise.fen,
    fenAfter: new Chess(exercise.fen).move(exercise.played_san).after,
    uci: exercise.played_uci,
    bestUci: exercise.best_uci,
    failed: true,
    explanation: exercise.explanation,
  };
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
