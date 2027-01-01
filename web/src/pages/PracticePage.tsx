import { useState } from "react";
import { Link, useLocation, useParams } from "react-router-dom";

import { api } from "../api";
import { Alert, Loading } from "../components/common";
import { ExerciseCard } from "../components/ExerciseCard";
import { formatDay } from "../format";
import { useAsync } from "../hooks";
import type { ExerciseAnswer, GameExercises } from "../types";

/** The player's mistakes of one game, one after another. Failed ones come back in the exercises of the day. */
export function PracticePage() {
  const { id } = useParams();
  const gameId = Number(id);
  const practice = useAsync(
    () =>
      Number.isInteger(gameId) && gameId > 0
        ? api.gameExercises(gameId)
        : Promise.reject(new Error("Identificador de partida no válido.")),
    [gameId],
  );
  if (practice.error) {
    return (
      <Alert kind="error">
        {practice.error} <Link to="/games">Volver a tus partidas</Link>
      </Alert>
    );
  }
  if (!practice.data) return <Loading label="Preparando los ejercicios…" />;
  return <Practice key={practice.data.game_id} practice={practice.data} />;
}

function Practice({ practice }: { practice: GameExercises }) {
  const { exercises, opponent, game_id } = practice;
  const { state } = useLocation(); // where the games list was, for the way back
  const [index, setIndex] = useState(0);
  // Only the first answer to each exercise counts, as on the server.
  const [answers, setAnswers] = useState<Record<string, ExerciseAnswer>>({});
  const [thoughts, setThoughts] = useState<Record<string, string>>({}); // told in this session
  const next = exercises[index];
  const exercise = next && { ...next, thought: thoughts[next.id] ?? next.thought };

  return (
    <div className="today">
      <Link className="back-link" to={`/games/${game_id}`} state={state}>
        Volver a la partida contra {opponent}
      </Link>
      {exercise ? (
        <ExerciseCard
          key={exercise.id}
          exercise={exercise}
          position={`Ejercicio ${index + 1} de ${exercises.length}`}
          onAnswered={(answer) => setAnswers((all) => ({ [exercise.id]: answer, ...all }))}
          onThought={(text) => setThoughts((all) => ({ ...all, [exercise.id]: text }))}
          onNext={() => setIndex(index + 1)}
        />
      ) : exercises.length === 0 ? (
        <section>
          <h1>No hay errores que practicar</h1>
          <p>En esta partida no cometiste ningún error grave, o aún no está analizada.</p>
        </section>
      ) : (
        <Finished
          answers={Object.values(answers)}
          onRepeat={() => {
            setAnswers({});
            setIndex(0);
          }}
        />
      )}
    </div>
  );
}

function Finished({ answers, onRepeat }: { answers: ExerciseAnswer[]; onRepeat: () => void }) {
  const solved = answers.filter((a) => a.solved).length;
  const reviews = answers.flatMap((a) => a.next_review ?? []).sort();
  return (
    <section>
      <h1>Partida practicada</h1>
      <p>
        Has resuelto a la primera {solved} de {answers.length}.{" "}
        {reviews.length > 0 &&
          `${reviews.length === 1 ? "Uno volverá" : `${reviews.length} volverán`} en tus ejercicios a partir del ${formatDay(reviews[0]!)}.`}
      </p>
      <button type="button" className="button" onClick={onRepeat}>
        Repetir
      </button>
    </section>
  );
}
