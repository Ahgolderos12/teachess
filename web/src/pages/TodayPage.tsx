import { Link } from "react-router-dom";

import { useAuth } from "../auth";
import { Alert, Loading, ResultBadge } from "../components/common";
import { Sparkline } from "../components/charts";
import { ExerciseCard } from "../components/ExerciseCard";
import { PlayersForm } from "../components/PlayersForm";
import { TeacherBand } from "../components/TeacherBand";
import { formatDay, formatNumber, openingName, PHASE_LABELS, PHASES } from "../format";
import { useDailyExercises } from "../exercises";
import { useStatus } from "../status";
import { useSync } from "../sync";
import { useTeacher } from "../teacher";
import type { Today } from "../types";

export function TodayPage() {
  const { status } = useStatus();
  const user = status?.users[0]; // the player with the most recent games
  if (!status) return <Loading />;
  if (!user) return <Welcome />;
  return <PlayerToday key={user} user={user} games={status.games} />;
}

function PlayerToday({ user, games }: { user: string; games: number }) {
  const { today, exercise, position, answer, next } = useDailyExercises(user);
  const { running: syncing } = useSync();
  const { minimized } = useTeacher();
  if (today.error) return <Alert kind="error">{today.error}</Alert>;
  if (!today.data) return <Loading />;
  const { progress, focus } = today.data;

  return (
    <div className="today">
      {!minimized && <TeacherBand user={user} focus={focus} pending={exercise !== null} />}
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
      <div className="today-summary">
        <Focus focus={focus} />
        <section>
          <h2>Últimas partidas</h2>
          <div>
            {today.data.recent.map((g) => (
              <Link key={g.game_id} to={`/games/${g.game_id}`} className="recent-game">
                <span className="recent-name">
                  <strong>{g.opponent}</strong>
                  <span>{openingName(g.opening)}</span>
                </span>
                <Sparkline values={g.win_curve} />
                <ResultBadge result={g.outcome ?? "unknown"} />
              </Link>
            ))}
          </div>
          <Link to="/games">{games === 1 ? "Ver tu partida" : `Ver las ${games}`}</Link>
        </section>
      </div>
    </div>
  );
}

function Focus({ focus }: { focus: Today["focus"] }) {
  const rates = PHASES.map((phase) => ({ phase, rate: focus.by_phase[phase].serious_per_100 }));
  const top = Math.max(1, ...rates.map((r) => r.rate ?? 0));
  return (
    <section>
      <h2>
        {focus.phase
          ? `Tu punto débil: ${focus.phase === "opening" ? "la" : "el"} ${PHASE_LABELS[focus.phase].toLowerCase()}`
          : "Tus errores por fase"}
      </h2>
      {focus.games === 0 ? (
        <p className="muted">Lo verás en cuanto haya partidas analizadas.</p>
      ) : (
        <>
          <p>
            Errores serios cada 100 jugadas tuyas,{" "}
            {focus.games === 1 ? "en tu última partida" : `en tus últimas ${focus.games} partidas`}:
          </p>
          {rates.map(({ phase, rate }) => (
            <div key={phase}>
              <div className="phase-bar-label">
                <span>{PHASE_LABELS[phase]}</span>
                <strong>{formatNumber(rate)}</strong>
              </div>
              <div className="phase-bar-track">
                <div
                  className={`phase-bar-fill ${phase === focus.phase ? "phase-bar-hot" : ""}`}
                  style={{ width: `${((rate ?? 0) / top) * 100}%` }}
                />
              </div>
            </div>
          ))}
        </>
      )}
      <Link to="/stats">Ver todo tu progreso</Link>
    </section>
  );
}

function DayDone({ progress }: { progress: Today["progress"] }) {
  const { done, solved, scheduled, next_review } = progress;
  return (
    <section>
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
    <section>
      <h1>{analysed ? "Hoy no hay errores que repasar" : "Preparando tus ejercicios"}</h1>
      <p>
        {analysed
          ? "En tus últimas partidas analizadas no hay errores serios. Juega alguna más y vuelve."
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
