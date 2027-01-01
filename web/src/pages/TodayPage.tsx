import { Link, Navigate } from "react-router-dom";

import { Alert, Loading } from "../components/common";
import { ExerciseCard } from "../components/ExerciseCard";
import { TeacherBand } from "../components/TeacherBand";
import { formatDay } from "../format";
import { useDailyExercises } from "../exercises";
import { useStatus } from "../status";
import { useSync } from "../sync";
import { useTeacher } from "../teacher";
import type { Today } from "../types";

/** The exercises of the day, opened from Inicio. */
export function TodayPage() {
  const { status } = useStatus();
  const user = status?.users[0]; // the player with the most recent games
  if (!status) return <Loading />;
  if (!user) return <Navigate to="/" replace />; // it welcomes new players
  return <PlayerToday key={user} user={user} />;
}

function PlayerToday({ user }: { user: string }) {
  const { today, tally, exercise, position, answer, next } = useDailyExercises(user);
  const { running: syncing } = useSync();
  const { minimized } = useTeacher();
  if (today.error) return <Alert kind="error">{today.error}</Alert>;
  if (!today.data) return <Loading />;
  const { progress, focus, week, streak } = today.data;

  return (
    <div className="today">
      {!minimized && <TeacherBand user={user} focus={focus} pending={exercise !== null} tally={tally} week={week} streak={streak} />}
      {exercise ? (
        <ExerciseCard
          key={exercise.id}
          exercise={exercise}
          position={position}
          onAnswered={answer}
          onNext={next}
        />
      ) : progress.done > 0 ? (
        <DayDone progress={progress} />
      ) : (
        <NoExercises analysed={focus.games} syncing={syncing} />
      )}
    </div>
  );
}

function DayDone({ progress }: { progress: Today["progress"] }) {
  const { done, solved, scheduled, next_review } = progress;
  return (
    <section className="day-done">
      <h1>Por hoy, hecho</h1>
      <p>
        Has resuelto a la primera {solved} de {done}.{" "}
        {scheduled > 0 &&
          `${scheduled === 1 ? "Queda 1 por repasar" : `Quedan ${scheduled} por repasar`}: vuelve el ${formatDay(next_review)}.`}
      </p>
      <Link to="/" className="button">
        Volver a Inicio
      </Link>
    </section>
  );
}

function NoExercises({ analysed, syncing }: { analysed: number; syncing: boolean }) {
  return (
    <section className="day-done">
      <h1>{analysed ? "Hoy no hay errores que repasar" : "Preparando tus ejercicios"}</h1>
      <p>
        {analysed
          ? "En tus últimas partidas analizadas no hay errores graves. Juega alguna más y vuelve."
          : syncing
            ? "Estoy analizando tus partidas. El primer ejercicio saldrá de tus propios errores."
            : "Tus partidas aún no están analizadas. Hazlo desde Partidas y aquí tendrás ejercicios."}
      </p>
      <Link to="/games" className="button">
        Ir a Partidas
      </Link>
    </section>
  );
}
