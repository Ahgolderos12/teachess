import { useEffect, useRef, useState } from "react";
import { Link, useLocation } from "react-router-dom";

import { api } from "../api";
import { useAsync } from "../hooks";
import { otherColor } from "../moves";
import { SHARED } from "../local/shared";
import { useStatus } from "../status";
import { NARROW, useTeacher } from "../teacher";
import { useTeacherChat } from "../teacherChat";
import type { Color, TeacherAnswer } from "../types";
import { CoachPanel } from "./CoachPanel";
import { Alert, Loading } from "./common";
import { LessonNews, type News } from "./Lesson";
import { CrownIcon, TeacherIcon } from "./TeacherIcon";
import { Moves } from "./Moves";
import { TeacherForm, TeacherMessages } from "./TeacherChat";
import { ThoughtChips } from "./ThoughtForm";

/** The Teacher on every screen: a round button that opens the panel. */
export function TeacherDock({ news = null }: { news?: News | null }) {
  const { panelOpen, minimized, open, close } = useTeacher();
  const { pathname } = useLocation();
  const onOwnPage = pathname === "/teacher";
  useEffect(() => {
    if (onOwnPage) close();
  }, [onOwnPage, close]);

  if (onOwnPage) return null;
  if (panelOpen) return <TeacherPanel news={news} />;
  if (pathname === "/today" && !minimized) return null; // the band is already there
  return (
    <button type="button" className="teacher-button" onClick={open} aria-label="Abrir el Teacher">
      <CrownIcon />
      {news && <span className="teacher-dot" role="status" aria-label="Tiene algo que contarte" />}
    </button>
  );
}

function TeacherPanel({ news }: { news: News | null }) {
  const { move, game, minimized, close, setMinimized } = useTeacher();
  const location = useLocation();
  // Opening the panel is reading it: it stays on top until the panel is closed.
  const [lesson, setLesson] = useState(news);
  useEffect(() => {
    if (!news) return;
    setLesson(news);
    news.done();
  }, [news?.game.id]);
  const { status } = useStatus();
  const { available, enabled, ai } = useTeacherChat();
  const { pathname } = location;
  const closeRef = useRef<HTMLButtonElement>(null);
  const user = status?.users[0];

  useEffect(() => {
    closeRef.current?.focus({ preventScroll: true });
    // On a phone the sheet takes the lower half: leave the board in the other one.
    if (window.matchMedia(NARROW).matches) {
      document.querySelector(".board-column, .exercise-board")?.scrollIntoView();
    }
    const onKey = (event: KeyboardEvent) => event.key === "Escape" && close();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [close]);

  return (
    <aside className="teacher-panel" aria-label="Teacher">
      <header className="teacher-panel-head">
        <TeacherIcon />
        <div>
          <h2>Teacher</h2>
          <MoveName />
        </div>
        <button
          ref={closeRef}
          type="button"
          className="teacher-close"
          onClick={close}
          aria-label="Minimizar el Teacher"
          title="Minimizar"
        >
          –
        </button>
      </header>
      <div className="teacher-panel-body">
        {game && game.exercises > 0 && !SHARED && (
          <Link
            to={`/games/${game.id}/practice`}
            state={location.state}
            className="button teacher-practice"
            onClick={close}
          >
            Practicar {game.exercises} {game.exercises === 1 ? "error" : "errores"} de esta partida
          </Link>
        )}
        {lesson && <LessonNews game={lesson.game} lesson={lesson.lesson} />}
        {move ? (
          <MoveTalk key={`${move.gameId}-${move.ply}`} gameId={move.gameId} ply={move.ply} />
        ) : user ? (
          <GeneralTalk key={user} user={user} />
        ) : (
          <p>Trae tus partidas y te cuento qué veo en ellas.</p>
        )}
        <TeacherMessages />
        {move && !enabled && status?.coach.web_enabled && (
          <details className="teacher-free">
            <summary>Preguntar con tus palabras</summary>
            <CoachPanel gameId={move.gameId} analyzed coach={status.coach} />
          </details>
        )}
      </div>
      <TeacherForm compact />
      <footer className="teacher-panel-foot">
        <span>
          {available
            ? `Las jugadas las calcula Stockfish. Lo que escribes lo responde ${
                ai === "claude" ? "Claude con tu plan" : "una IA gratuita, que puede equivocarse"
              }.`
            : "Respuestas de Stockfish y tus partidas, sin IA."}
        </span>
        <Link to="/teacher">Lo que recuerdo de ti</Link>
        {pathname === "/today" && minimized && (
          <button type="button" className="link-button" onClick={() => setMinimized(false)}>
            Volver a salir en los ejercicios
          </button>
        )}
      </footer>
    </aside>
  );
}

function MoveName() {
  const { move } = useTeacher();
  const asked = useAsync(
    () => (move ? api.moveQuestions(move.gameId, move.ply) : Promise.resolve(null)),
    [move?.gameId, move?.ply],
  );
  return <p>{move && asked.data ? <Moves text={`Contigo en ${asked.data.move}`} /> : "Pregúntame por tu juego"}</p>;
}

interface Turn {
  id: string;
  question: string;
  answer: TeacherAnswer | null; // null while it is being fetched
  error?: string;
}

function MoveTalk({ gameId, ply }: { gameId: number; ply: number }) {
  const asked = useAsync(() => api.moveQuestions(gameId, ply), [gameId, ply]);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [told, setTold] = useState<string | null>(null);
  if (asked.error) return <Alert kind="error">{asked.error}</Alert>;
  if (!asked.data) return <Loading />;
  const { questions, by_user, thought } = asked.data;
  const idea = told ?? thought;
  const mover: Color = asked.data.move.includes("...") ? "black" : "white";
  const failed = questions[0]?.id === "why";

  const ask = (id: string, question: string) => {
    const settle = (change: Partial<Turn>) =>
      setTurns((all) => all.map((t) => (t.id === id ? { ...t, ...change } : t)));
    setTurns((all) => [...all, { id, question, answer: null }]);
    api
      .answerQuestion(gameId, ply, id)
      .then((answer) => settle({ answer }))
      .catch((err: unknown) => settle({ error: err instanceof Error ? err.message : String(err) }));
  };

  return (
    <>
      {by_user && failed && (
        <div className="teacher-says">
          <p>¿Qué te pasó aquí?</p>
          <ThoughtChips gameId={gameId} ply={ply} saved={idea} onSaved={setTold} />
        </div>
      )}
      {idea && !(by_user && failed) && <p className="teacher-says">Me contaste: «{idea}».</p>}
      <Conversation turns={turns} mover={mover} />
      <Questions
        mover={mover}
        questions={questions.filter((q) => !turns.some((t) => t.id === q.id))}
        onAsk={ask}
      />
    </>
  );
}

function GeneralTalk({ user }: { user: string }) {
  const asked = useAsync(() => api.generalQuestions(user), [user]);
  const [turns, setTurns] = useState<Turn[]>([]);
  if (asked.error) return <Alert kind="error">{asked.error}</Alert>;
  if (!asked.data) return <Loading />;
  if (asked.data.length === 0) return <p>En cuanto haya partidas analizadas te cuento qué veo.</p>;
  return (
    <>
      <Conversation turns={turns} />
      <Questions
        questions={asked.data.filter((q) => !turns.some((t) => t.id === q.id))}
        onAsk={(id, question) => {
          const { answer } = asked.data!.find((q) => q.id === id)!;
          setTurns((all) => [...all, { id, question, answer }]);
        }}
      />
      <p className="muted small">Abre una partida y podrás preguntarme por cada jugada.</p>
    </>
  );
}

function Questions({
  questions,
  mover = null,
  onAsk,
}: {
  questions: { id: string; text: string }[];
  mover?: Color | null; // who made the move they ask about
  onAsk: (id: string, text: string) => void;
}) {
  return (
    <div className="teacher-questions">
      {questions.map((q) => (
        <button key={q.id} type="button" onClick={() => onAsk(q.id, q.text)}>
          <Moves text={q.text} color={mover} />
        </button>
      ))}
    </div>
  );
}

function Conversation({ turns, mover = null }: { turns: Turn[]; mover?: Color | null }) {
  return (
    <div className="teacher-talk-list" aria-live="polite">
      {turns.map((t) => (
        <div key={t.id}>
          <p className="teacher-asked"><Moves text={t.question} color={mover} /></p>
          {t.error ? (
            <Alert kind="error">{t.error}</Alert>
          ) : t.answer ? (
            <div className="teacher-says">
              <p>
                <Moves
                  text={t.answer.text}
                  color={(san) =>
                    mover && (t.answer!.own_moves?.includes(san) ? mover : otherColor(mover))
                  }
                />
              </p>
              <Examples examples={t.answer.examples} />
            </div>
          ) : (
            <Loading label="Mirando tus partidas…" />
          )}
        </div>
      ))}
    </div>
  );
}

export function Examples({ examples }: { examples: TeacherAnswer["examples"] }) {
  if (examples.length === 0) return null;
  return (
    <ul className="teacher-examples">
      {examples.map((e) => (
        <li key={`${e.game_id}-${e.ply}`}>
          <Link to={`/games/${e.game_id}?ply=${e.ply}`}>
            <Moves text={e.move} /> contra {e.opponent}
          </Link>
        </li>
      ))}
    </ul>
  );
}
