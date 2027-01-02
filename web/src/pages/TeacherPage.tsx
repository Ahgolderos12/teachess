import { useEffect, useState } from "react";
import { Link, useLocation, useSearchParams } from "react-router-dom";

import { api } from "../api";
import { Alert, Loading } from "../components/common";
import { ExerciseCard } from "../components/ExerciseCard";
import { LatestLessonCard } from "../components/Lesson";
import { Moves } from "../components/Moves";
import { TeacherIcon } from "../components/TeacherIcon";
import { TeacherForm, TeacherMessages } from "../components/TeacherChat";
import { Examples } from "../components/TeacherPanel";
import { ThoughtForm } from "../components/ThoughtForm";
import { useDailyExercises } from "../exercises";
import { PHASE_LABELS } from "../format";
import { type AsyncState } from "../hooks";
import { useSection } from "../sections";
import { useStatus } from "../status";
import { useTeacherChat } from "../teacherChat";
import type { PlayerMemory, SaidThought, Supposition } from "../types";

export function TeacherPage() {
  const { status } = useStatus();
  if (!status) return <Loading />;
  const user = status.users[0];
  if (!user) {
    return (
      <section className="narrow">
        <h1>Todavía no te conozco</h1>
        <p>Trae tus partidas y prepararé la clase con tus propios errores.</p>
        <Link to="/import" className="button">
          Importar partidas
        </Link>
      </section>
    );
  }
  return <Teacher key={user} user={user} />;
}

function Teacher({ user }: { user: string }) {
  const { today, exercise, position, answer, next } = useDailyExercises(user);
  const memory = useSection("memory", user);
  const { enabled } = useTeacherChat();
  const { hash } = useLocation();
  const ready = memory.data !== null && today.data !== null;
  useEffect(() => {
    if (ready && hash) document.getElementById(hash.slice(1))?.scrollIntoView();
  }, [ready, hash]);

  const phase = today.data?.focus.phase;
  return (
    <div className="today teacher-page">
      <header className="teacher-band teacher-band-small">
        <TeacherIcon />
        <div>
          <h1>Clase de hoy: {phase ? PHASE_LABELS[phase].toLowerCase() : "tus errores"}</h1>
          <p>Yo pregunto primero, y Stockfish comprueba cada jugada.</p>
        </div>
      </header>
      <div className={enabled ? "class-layout" : undefined}>
        <div className="class-board">
          {today.error && <Alert kind="error">{today.error}</Alert>}
          {!today.data ? (
            !today.error && <Loading />
          ) : exercise ? (
            <ExerciseCard
              key={exercise.id}
              exercise={exercise}
              position={position}
              onAnswered={answer}
              onThought={memory.reload}
              onNext={next}
            />
          ) : (
            <section>
              <h2>No quedan ejercicios por hoy</h2>
              <p>
                Vuelve mañana, o practica una de <Link to="/games">tus partidas</Link>.
              </p>
            </section>
          )}
        </div>
        <Talk />
      </div>
      <LatestLessonCard user={user} />
      <Memory user={user} memory={memory} />
    </div>
  );
}

/**
 * What is remembered, in a few sentences, each with how sure it is: measured, supposed or told.
 * Everything told can still be read, changed and deleted below them.
 */
function Memory({ user, memory }: { user: string; memory: AsyncState<PlayerMemory> }) {
  const { data, error, reload } = memory;
  const often = data && mostSaid(data.said);
  return (
    <section id="memoria" className="memory-section">
      <h2>Lo que recuerdo de ti</h2>
      {error && <Alert kind="error">{error}</Alert>}
      {!data ? (
        !error && <Loading />
      ) : (
        <>
          <ul className="memory-phrases">
            {data.measured.slice(0, PHRASES).map((m) => (
              <li key={m.kind}>
                <span className="memory-tag memory-tag-measured">Medido</span>
                <strong>{m.title}</strong>
              </li>
            ))}
            {data.supposed.map((s) => (
              <li key={s.kind}>
                <span className="memory-tag memory-tag-supposed">Supongo</span>
                <Supposed user={user} supposition={s} onChange={reload} />
              </li>
            ))}
            {often && (
              <li>
                <span className="memory-tag memory-tag-said">Me dijiste</span>
                <span>
                  <strong>«{often.text}»</strong>, {often.times} veces.
                </span>
              </li>
            )}
          </ul>
          {data.measured.length === 0 && data.supposed.length === 0 && data.said.length === 0 && (
            <p className="muted">Aún nada: necesito más partidas analizadas.</p>
          )}
          {data.said.length > 0 && (
            <details className="memory-told">
              <summary>Ver y borrar lo que me has contado ({data.said.length})</summary>
              <SaidList said={data.said} onChange={reload} />
            </details>
          )}
        </>
      )}
    </section>
  );
}

const PHRASES = 3; // measured patterns: more than this is a report, and Progreso has it

/** The thing told most often, once it has been told more than once. */
function mostSaid(said: SaidThought[]): { text: string; times: number } | null {
  const times = new Map<string, number>();
  for (const { text } of said) times.set(text, (times.get(text) ?? 0) + 1);
  const [top] = [...times].sort((a, b) => b[1] - a[1]);
  return top && top[1] > 1 ? { text: top[0], times: top[1] } : null;
}

const SHOWN = 5;

function SaidList({ said, onChange }: { said: SaidThought[]; onChange: () => void }) {
  const [all, setAll] = useState(false);
  return (
    <>
      {(all ? said : said.slice(0, SHOWN)).map((t) => (
        <Said key={`${t.game_id}-${t.ply}`} thought={t} onChange={onChange} />
      ))}
      {said.length > SHOWN && !all && (
        <button type="button" className="link-button" onClick={() => setAll(true)}>
          Ver las {said.length}
        </button>
      )}
    </>
  );
}

function Said({ thought, onChange }: { thought: SaidThought; onChange: () => void }) {
  const [mode, setMode] = useState<"view" | "edit" | "delete">("view");
  const [error, setError] = useState<string | null>(null);
  const { game_id, ply, text, move, opponent } = thought;
  const remove = () =>
    api
      .deleteThought(game_id, ply)
      .then(onChange)
      .catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)));
  return (
    <div className="memory-item">
      {mode === "edit" ? (
        <ThoughtForm
          gameId={game_id}
          ply={ply}
          initial={text}
          label="Guardar"
          onSaved={() => {
            setMode("view");
            onChange();
          }}
        >
          <button type="button" className="link-button" onClick={() => setMode("view")}>
            Cancelar
          </button>
        </ThoughtForm>
      ) : (
        <>
          <p>«{text}»</p>
          <p className="small">
            <Link to={`/games/${game_id}?ply=${ply}`}>
              <Moves text={move} /> contra {opponent}
            </Link>
          </p>
          <div className="memory-actions">
            {mode === "delete" ? (
              <>
                <span>¿Lo borro?</span>
                <button type="button" className="link-button" onClick={remove}>
                  Sí, borrar
                </button>
                <button type="button" className="link-button" onClick={() => setMode("view")}>
                  No
                </button>
              </>
            ) : (
              <>
                <button type="button" className="link-button" onClick={() => setMode("edit")}>
                  Cambiar
                </button>
                <button type="button" className="link-button" onClick={() => setMode("delete")}>
                  Borrar
                </button>
              </>
            )}
          </div>
        </>
      )}
      {error && <p className="error-text">{error}</p>}
    </div>
  );
}

function Supposed({
  user,
  supposition,
  onChange,
}: {
  user: string;
  supposition: Supposition;
  onChange: () => void;
}) {
  const [error, setError] = useState<string | null>(null);
  const { kind, text, evidence, examples, agrees } = supposition;
  const judge = (value: boolean | null) =>
    api
      .judgeSupposition(user, kind, value)
      .then(onChange)
      .catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)));
  return (
    <div className={`memory-item ${agrees === false ? "memory-rejected" : ""}`}>
      <strong>{text}</strong>
      <p>{evidence}</p>
      {agrees !== false && <Examples examples={examples} />}
      <div className="memory-actions">
        {agrees === null ? (
          <>
            <span>¿Es así?</span>
            <button type="button" className="link-button" onClick={() => judge(true)}>
              Sí
            </button>
            <button type="button" className="link-button" onClick={() => judge(false)}>
              No es eso
            </button>
          </>
        ) : (
          <>
            <span>{agrees ? "Me has dicho que sí." : "Descartado: no lo tendré en cuenta."}</span>
            <button type="button" className="link-button" onClick={() => judge(null)}>
              Deshacer
            </button>
          </>
        )}
      </div>
      {error && <p className="error-text">{error}</p>}
    </div>
  );
}

const STARTERS = [
  "¿Qué es lo que más me hace perder partidas?",
  "¿Qué debería trabajar esta semana?",
  "Repasemos mi última partida.",
];

/** The conversation with the Teacher, next to today's class. */
function Talk() {
  const { enabled, available, ai, choices, choose, refresh, turns, send } = useTeacherChat();
  const [params] = useSearchParams();
  const [problem, setProblem] = useState<string | null>(null);
  if (!enabled) return null; // it would run on somebody else's subscription
  const fail = (err: unknown) => setProblem(err instanceof Error ? err.message : String(err));
  return (
    <section id="clase" className="class-chat">
      <header>
        <h2>Habla conmigo</h2>
        <p>Conozco tus partidas y lo que me has contado, y compruebo las jugadas con Stockfish.</p>
      </header>
      <div className="class-chat-body">
      {choices.length > 1 && (
        <div className="teacher-choice">
          <span className="muted small">Responde</span>
          <div className="tabs" role="group" aria-label="Qué IA responde">
            {choices.map((option) => (
              <button
                key={option}
                type="button"
                className={option === ai ? "tab tab-active" : "tab"}
                aria-pressed={option === ai}
                onClick={() => {
                  if (option === ai) return;
                  setProblem(null);
                  choose(option).catch(fail);
                }}
              >
                {option === "claude" ? "Claude (tu plan)" : "IA gratuita"}
              </button>
            ))}
          </div>
        </div>
      )}
      {params.get("ia") === "error" && !available && (
        <Alert kind="error">No se ha podido conectar la IA. Prueba otra vez.</Alert>
      )}
      <TeacherMessages />
      {available && turns.length === 0 && (
        <div className="teacher-starters">
          <button
            type="button"
            className="button"
            onClick={() => send("Empieza la clase.", { shown: "Empecemos la clase", alone: true })}
          >
            Empezar la clase
          </button>
          {STARTERS.map((text) => (
            <button
              key={text}
              type="button"
              className="thought-chip"
              onClick={() => send(text, { alone: true })}
            >
              {text}
            </button>
          ))}
        </div>
      )}
      </div>
      <TeacherForm />
      {available && ai === "openrouter" && (
        <p className="muted small">
          Responde una IA gratuita, que puede equivocarse: fíate de Stockfish.{" "}
          <button
            type="button"
            className="link-button"
            onClick={() =>
              api.disconnectTeacher().then(refresh).catch(fail)
            }
          >
            Desconectar la IA
          </button>
        </p>
      )}
      {problem && <Alert kind="error">{problem}</Alert>}
    </section>
  );
}
