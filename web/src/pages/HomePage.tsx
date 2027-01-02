import { useState } from "react";
import { Link } from "react-router-dom";

import { PasteButton } from "../components/PasteGame";
import { ActivityMap } from "../components/ActivityMap";
import { BadgedBoard } from "../components/BadgedBoard";
import { Alert, Loading } from "../components/common";
import { DayTally } from "../components/DayTally";
import { RatingChange } from "../components/GameCard";
import { GameFacts } from "../components/GameFacts";
import { GoalCard } from "../components/GoalCard";
import { MiniBoard } from "../components/MiniBoard";
import { openingPath } from "../components/OpeningChip";
import { ProfileBand } from "../components/ProfileBand";
import { RecordBar } from "../components/RecordBar";
import { SkillsCard } from "../components/SkillsCard";
import { TeacherIcon } from "../components/TeacherIcon";
import { WeekCard } from "../components/WeekCard";
import { Welcome } from "../components/Welcome";
import { COLOR_LABELS, formatNumber, openingName, PHASE_LABELS, winPct } from "../format";
import { useSeen } from "../motion";
import { latestGames, mainOpenings } from "../profile";
import { examplePath, findingCost, findingExamples, findingText } from "../progress";
import { useSection } from "../sections";
import { useStatus } from "../status";
import { useSync, useSyncFinished, useSyncProgress } from "../sync";
import type { Diagnosis, GameRow, PlayerStats, TimeClass, Today } from "../types";

const LATEST = 6;
const OPENINGS_EACH = 2;
const RATINGS = 3;
const RESULTS = { win: "Victoria", loss: "Derrota", draw: "Tablas", unknown: "Sin acabar" };

export function HomePage() {
  const { status } = useStatus();
  const user = status?.users[0]; // the player with the most recent games
  if (!status) return <Loading />;
  if (!user) return <Welcome />;
  return <Home key={user} user={user} />;
}

/** The player at a glance. Each part shows as soon as it is ready and leads to its section. */
function Home({ user }: { user: string }) {
  const games = useSection("games", ""); // as Partidas opens: already loaded
  const today = useSection("today", user);
  const stats = useSection("stats", user);
  const diagnosis = useSection("diagnosis", user);
  useSyncProgress(games.reload);
  useSyncFinished(() => {
    today.reload();
    stats.reload();
    diagnosis.reload();
  });

  const own = (games.data?.games ?? []).filter((g) => g.username === user);
  const latest = latestGames(own, LATEST);
  const errors = new Set([games, today, stats, diagnosis].map((section) => section.error).filter(Boolean));
  const s = stats.data;
  const [timeClass, setTimeClass] = useState<TimeClass | null>(null);
  const ratings = s?.summary.ratings.slice(0, RATINGS) ?? [];
  const rating = ratings.find((r) => r.time_class === timeClass) ?? ratings[0];
  const skills = s?.skills.find((row) => row.time_class === rating?.time_class);
  return (
    <div className="home">
      <ProfileBand user={user} stats={s} games={own} ratings={ratings} shown={rating} onChoose={setTimeClass} />
      {[...errors].map((error) => (
        <Alert key={error} kind="error">
          {error}
        </Alert>
      ))}
      {latest.length === 0 && own.length > 0 && (
        <Alert kind="info">
          Todas tus partidas son no evaluadas y por eso no cuentan aquí. Puedes contarlas en{" "}
          <Link to="/settings">Ajustes</Link>.
        </Alert>
      )}
      <div className="home-main">
        {today.data ? <Training today={today.data} /> : !today.error && <Loading />}
        {latest.length > 0 ? <LatestGames games={latest} /> : !games.data && !games.error && <Loading />}
      </div>
      {s ? (
        <>
          {skills && <SkillsCard key={skills.time_class} skills={skills} />}
          <div className="home-aims">
            <WeekCard stats={s} />
            <GoalCard user={user} stats={s} games={own} />
          </div>
          <div className="home-more">
            <ActivityMap stats={s} />
            {s.openings.length > 0 && <Openings stats={s} />}
            {diagnosis.data && <Costliest diagnosis={diagnosis.data} />}
          </div>
        </>
      ) : (
        !stats.error && <Loading />
      )}
    </div>
  );
}

/** The Teacher's exercises of the day, with the board of the next one. */
function Training({ today }: { today: Today }) {
  const { running: syncing } = useSync();
  const { exercises, progress, focus, week, streak } = today;
  const next = exercises[0];
  const phase = focus.phase && PHASE_LABELS[focus.phase].toLowerCase();
  const tally = { done: progress.done, solved: progress.solved, total: progress.done + exercises.length };
  return (
    <section className={next ? "training" : "training training-plain"} aria-label="Ejercicios de hoy">
      {next ? (
        <Link to="/today" className="training-board" aria-label="Resolver el ejercicio">
          <MiniBoard fen={next.fen} orientation={next.color} />
        </Link>
      ) : (
        <span className="training-badge">
          <TeacherIcon />
        </span>
      )}
      <div className="training-text">
        <h2>
          {next
            ? progress.done > 0
              ? "Sigue con tus ejercicios"
              : phase
                ? `Hoy toca ${phase}`
                : "Hoy toca entrenar"
            : progress.done > 0
              ? "Por hoy, hecho"
              : focus.games > 0
                ? "Hoy no hay errores que repasar"
                : "Preparando tus ejercicios"}
        </h2>
        <p>
          {next
            ? `Juegan ${next.color === "white" ? "blancas" : "negras"}. En tu partida contra ${next.opponent} fallaste aquí: ¿qué jugarías ahora?`
            : progress.done > 0
              ? "Mañana tendrás más, sacados de tus propias partidas."
              : focus.games > 0
                ? "En tus últimas partidas no hay errores graves. Juega alguna más y vuelve."
                : syncing
                  ? "Estoy analizando tus partidas. Saldrán de tus propios errores."
                  : "Saldrán de tus propios errores, cuando haya partidas analizadas."}
        </p>
        {next && (
          <Link to="/today" className="button button-gold">
            {progress.done > 0 ? "Seguir" : "Empezar"}
          </Link>
        )}
      </div>
      <DayTally tally={tally} week={week} streak={streak} />
    </section>
  );
}

function LatestGames({ games }: { games: GameRow[] }) {
  return (
    <section className="home-card latest">
      <header>
        <h2>Últimas partidas</h2>
        <span className="latest-links">
          <PasteButton className="button button-small" />
          <Link to="/games" className="button button-small button-secondary">
            Ver todas
          </Link>
        </span>
      </header>
      <div className="latest-columns" aria-hidden="true">
        <span>Precisión</span>
        <span>ELO</span>
      </div>
      <ul>
        {games.map((g) => (
          <li key={g.id}>
            <Link to={`/games/${g.id}`}>
              <MiniBoard fen={g.final_fen} orientation={g.user_color} lastMove={g.last_move?.uci} />
              <span className="latest-who">
                <span>
                  <span className={`outcome outcome-${g.user_result}`}>{RESULTS[g.user_result]}</span>{" "}
                  <strong>{g.opponent}</strong>
                  {g.opponent_elo !== null && <span className="muted"> {g.opponent_elo}</span>}
                </span>
                <GameFacts game={g} />
              </span>
              <span className="latest-figure">
                <span className="sr-only">Precisión </span>
                <strong>{formatNumber(g.summary?.accuracy, 0)}</strong>
              </span>
              <span className="latest-figure">
                <span className="sr-only">ELO </span>
                <strong>{g.user_elo ?? "—"}</strong>
                <RatingChange change={g.rating_change} />
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Openings({ stats }: { stats: PlayerStats }) {
  const seen = useSeen();
  return (
    <section className="home-card" {...seen}>
      <header>
        <h2>Tus aperturas</h2>
        <Link to="/openings" className="button button-small button-secondary">
          Ver todas
        </Link>
      </header>
      <ul className="home-openings">
        {mainOpenings(stats.openings, OPENINGS_EACH).map((o) => (
          <li key={`${o.opening}-${o.color}`}>
            <Link to={openingPath(o.opening, o.color)}>
              <span className="home-opening-name">
                <span className={`side side-${o.color}`} aria-hidden="true" />
                <strong>{openingName(o.opening)}</strong>
                <span className="sr-only">con {COLOR_LABELS[o.color].toLowerCase()}</span>
              </span>
              <strong>{winPct(o)}&nbsp;%</strong>
            </Link>
            <RecordBar record={o} />
          </li>
        ))}
      </ul>
    </section>
  );
}

/** The pattern that loses most points, with a move that shows it. */
function Costliest({ diagnosis }: { diagnosis: Diagnosis }) {
  const finding = diagnosis.findings[0];
  if (!finding) return null;
  const example = findingExamples([finding])[0];
  return (
    <section className="home-card home-finding">
      <header>
        <h2>Lo que más te cuesta</h2>
        <Link to="/stats" className="button button-small button-secondary">
          Ver más
        </Link>
      </header>
      <div>
        {example && (
          <Link to={examplePath(example)} aria-label={`Ver la jugada contra ${example.opponent}`}>
            <BadgedBoard fen={example.fen} orientation={example.color} move={example.uci} badge={example.badge} />
          </Link>
        )}
        <div>
          <h3>{finding.title}</h3>
          <p className="finding-cost">{findingCost(finding)}</p>
          <p>{findingText(finding.summary)}</p>
        </div>
      </div>
    </section>
  );
}
