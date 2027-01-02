import { useEffect, useState } from "react";
import { Link, useLocation } from "react-router-dom";

import { isNews, readSeen, saveSeen } from "../lesson";
import { otherColor } from "../moves";
import { type Arrival } from "../opening";
import { useSection } from "../sections";
import { useStatus } from "../status";
import { useSyncFinished } from "../sync";
import { useTeacher } from "../teacher";
import type { Color, GameLesson } from "../types";
import { Moves } from "./Moves";
import { CrownIcon } from "./TeacherIcon";

/** One thing to learn from a game: what to do next time, what happened and how often. */
export function LessonText({ lesson, color }: { lesson: GameLesson; color?: Color }) {
  // Without a number, the moves are the rival's reply, or the player's if it names the best one.
  const loose = color && (lesson.names_best ? color : otherColor(color));
  return (
    <>
      <strong className="lesson-title">{lesson.title}</strong>
      <p>
        <Moves text={lesson.text} color={loose} />
      </p>
      {lesson.habit && <p className="lesson-habit">{lesson.habit}</p>}
    </>
  );
}

const PLAY_IT: Arrival = { play: true }; // it has just arrived: on the board, move by move

/** On any screen, when the player's last game has just arrived with its analysis. */
export function LessonNotice() {
  const user = useStatus().status?.users[0];
  return user ? <Notice key={user} user={user} /> : null;
}

function Notice({ user }: { user: string }) {
  const latest = useSection("lesson", user);
  useSyncFinished(latest.reload);
  const { panelOpen } = useTeacher();
  const { pathname } = useLocation();
  const [seen, setSeen] = useState(readSeen);
  const game = latest.data?.game;
  const done = (id: number) => {
    saveSeen(id);
    setSeen(id);
  };
  // Its own page already has it.
  const there = game != null && pathname === `/games/${game.id}`;
  useEffect(() => {
    if (there) done(game.id);
  }, [there, game?.id]);

  const busy = panelOpen || there || pathname === "/teacher" || pathname === "/today" || pathname.endsWith("/practice");
  if (busy || !game || !latest.data?.lesson || !isNews(latest.data, seen, new Date())) return null;
  const { lesson } = latest.data;
  return (
    <aside className="lesson-notice" role="status" aria-label="Lección de tu última partida">
      <header>
        <CrownIcon />
        <span>Tu partida contra {game.opponent}</span>
        <button type="button" onClick={() => done(game.id)} aria-label="Cerrar la lección">
          <svg viewBox="0 0 12 12" aria-hidden="true">
            <path d="M2 2l8 8M10 2l-8 8" />
          </svg>
        </button>
      </header>
      <LessonText lesson={lesson} color={game.user_color} />
      <div className="lesson-links">
        <Link to={`/games/${game.id}`} state={PLAY_IT} className="button button-small">
          Ver la partida
        </Link>
        {lesson.ply && (
          <Link to={lessonPath(game.id, lesson)} className="button button-small">
            Ver la jugada
          </Link>
        )}
      </div>
    </aside>
  );
}

/** In the page of the Teacher: the last game, whenever it was. */
export function LatestLessonCard({ user }: { user: string }) {
  const { data } = useSection("lesson", user);
  if (!data?.game || !data.lesson) return null;
  return (
    <section className="lesson-card">
      <h2>
        <CrownIcon /> Lo que deja tu última partida, contra {data.game.opponent}
      </h2>
      <LessonText lesson={data.lesson} color={data.game.user_color} />
      <Link to={lessonPath(data.game.id, data.lesson)} className="outside-link">
        {data.lesson.ply ? "Ver la jugada" : "Ver la partida"}
      </Link>
    </section>
  );
}

const lessonPath = (gameId: number, { ply }: GameLesson) => `/games/${gameId}${ply ? `?ply=${ply}` : ""}`;
