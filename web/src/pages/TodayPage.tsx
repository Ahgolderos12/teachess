import { Link } from "react-router-dom";

import { useAuth } from "../auth";
import { Alert, Loading } from "../components/common";
import { LabelBars } from "../components/charts";
import { ExerciseCard } from "../components/ExerciseCard";
import { Featured } from "../components/GamesForm";
import { PlayersForm } from "../components/PlayersForm";
import { TeacherBand } from "../components/TeacherBand";
import { formatDay, PHASE_LABELS, PHASES } from "../format";
import { useDailyExercises } from "../exercises";
import { useSection } from "../sections";
import { useStatus } from "../status";
import { useSync, useSyncProgress } from "../sync";
import { useTeacher } from "../teacher";
import type { GameRow, Today } from "../types";

export function TodayPage() {
  const { status } = useStatus();
  const user = status?.users[0]; // the player with the most recent games
  if (!status) return <Loading />;
  if (!user) return <Welcome />;
  return <PlayerToday key={user} user={user} />;
}

function PlayerToday({ user }: { user: string }) {
  const { today, tally, exercise, position, answer, next } = useDailyExercises(user);
  const { running: syncing } = useSync();
  const { minimized } = useTeacher();
  const games = useSection("games", ""); // as Partidas opens: already loaded
  useSyncProgress(games.reload);
  if (today.error) return <Alert kind="error">{today.error}</Alert>;
  if (!today.data) return <Loading />;
  const { progress, focus, week, streak } = today.data;
  const last = games.data?.games
    .filter((g) => g.username === user && g.counted !== false && g.user_result !== "unknown")
    .reduce<GameRow | null>((a, b) => (a && a.sort_date >= b.sort_date ? a : b), null);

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
      <div className={last ? "games-form" : "games-form games-form-single"}>
        {last && <Featured game={last} review={false} />}
        <Focus focus={focus} />
      </div>
    </div>
  );
}

function Focus({ focus }: { focus: Today["focus"] }) {
  return (
    <section className="form-chart">
      <h2>
        {focus.phase
          ? `Tu punto débil: ${focus.phase === "opening" ? "la" : "el"} ${PHASE_LABELS[focus.phase].toLowerCase()}`
          : "Tus errores por fase"}
      </h2>
      {focus.games === 0 ? (
        <p className="muted">Lo verás en cuanto haya partidas analizadas.</p>
      ) : (
        <>
          <LabelBars
            rows={PHASES.map((phase) => ({
              key: PHASE_LABELS[phase],
              value: focus.by_phase[phase].serious_per_100,
              hot: phase === focus.phase,
            }))}
          />
          <p className="muted small">
            Errores graves cada 100 jugadas tuyas,{" "}
            {focus.games === 1 ? "en tu última partida" : `en tus últimas ${focus.games} partidas`}.
          </p>
        </>
      )}
      <Link to="/stats" className="button button-secondary button-small">
        Ver todo tu progreso
      </Link>
    </section>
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
      <Link to="/games" className="button">
        Ver tus partidas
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

function Welcome() {
  const { status, reload } = useStatus();
  const { sync, running, refresh } = useSync();
  const { user: account } = useAuth().session;
  const players = status?.default_users;
  const failure = !running && sync?.job?.status === "error" ? sync.job.error : null;
  return (
    <section className="narrow">
      <h1>Aprende de tus propias partidas</h1>
      <p>
        Escribe tu usuario y Teachess descarga tus partidas, las analiza y cada día te propone resolver
        uno de tus errores.
      </p>
      {running ? (
        <Loading label={sync?.job?.message || "Descargando tus partidas…"} />
      ) : (
        <>
          {failure && <Alert kind="error">{failure}</Alert>}
          {account ? (
            <Link to="/account" className="button">
              Poner mis usuarios
            </Link>
          ) : (
            <PlayersForm
              key={`${players?.chesscom}-${players?.lichess}`}
              players={players}
              button="Traer mis partidas"
              onSaved={() => {
                reload();
                refresh();
              }}
            />
          )}
          <p>
            <Link to="/import">Importar un archivo PGN</Link>
          </p>
        </>
      )}
    </section>
  );
}
