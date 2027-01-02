import { useEffect, useState } from "react";
import { Link, useLocation } from "react-router-dom";

import { api } from "../api";
import { useAsync } from "../hooks";
import { isNews, readSeen, saveSeen } from "../lesson";
import { otherColor } from "../moves";
import { type Arrival } from "../opening";
import { sectionKey, useSection } from "../sections";
import { useStatus } from "../status";
import { useSyncFinished } from "../sync";
import type { Color, GameLesson, LatestLesson } from "../types";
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

export interface News {
  game: NonNullable<LatestLesson["game"]>;
  lesson: GameLesson;
  done: () => void; // the player has had it in front of them
}

/**
 * The lesson of a game that has just arrived, until the player has seen it. Nothing pops up: the
 * Teacher's button shows a dot and its panel opens with it.
 */
export function useLessonNews(): News | null {
  const user = useStatus().status?.users[0] ?? "";
  const latest = useAsync(
    () => (user ? api.lesson(user) : Promise.resolve(null)),
    [user],
    sectionKey("lesson", user),
  );
  useSyncFinished(latest.reload);
  const { pathname } = useLocation();
  const [seen, setSeen] = useState(readSeen);
  const game = latest.data?.game;
  const done = (id: number) => {
    saveSeen(id);
    setSeen(id);
  };
  // Its own page and the Teacher's already have it.
  const there = game != null && (pathname === `/games/${game.id}` || pathname === "/teacher");
  useEffect(() => {
    if (there) done(game.id);
  }, [there, game?.id]);

  if (there || !game || !latest.data?.lesson || !isNews(latest.data, seen, new Date())) return null;
  return { game, lesson: latest.data.lesson, done: () => done(game.id) };
}

/** At the top of the Teacher's panel, the first time it is opened after a new game. */
export function LessonNews({ game, lesson }: Pick<News, "game" | "lesson">) {
  return (
    <section className="lesson-news" aria-label="Lección de tu última partida">
      <h3>Tu partida contra {game.opponent}</h3>
      <LessonText lesson={lesson} color={game.user_color} />
      <div className="lesson-links">
        <Link to={`/games/${game.id}`} state={PLAY_IT} className="button button-small">
          Ver la partida
        </Link>
        {lesson.ply && (
          <Link to={lessonPath(game.id, lesson)} className="button button-small button-secondary">
            Ver la jugada
          </Link>
        )}
      </div>
    </section>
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
