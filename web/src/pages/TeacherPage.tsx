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
import { findingText } from "../progress";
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

/** Said, measured and supposed, side by side: they are not equally certain. */
function Memory({ user, memory }: { user: string; memory: AsyncState<PlayerMemory> }) {
  const { data, error, reload } = memory;
  return (
    <section id="memoria" className="memory-section">
      <div>
        <h2>Lo que recuerdo de ti</h2>
        <p className="muted">Puedes cambiarlo o borrarlo cuando quieras.</p>
      </div>
      {error && <Alert kind="error">{error}</Alert>}
      {!data ? (
        !error && <Loading />
      ) : (
        <div className="memory">
          <div className="memory-said">
            <h3>Lo que me has dicho</h3>
            {data.said.length === 0 && (
              <p className="muted">Aún nada. Te preguntaré en cada ejercicio.</p>
            )}
            <SaidList said={data.said} onChange={reload} />
          </div>
          <div className="memory-measured">
            <h3>Lo que mide Stockfish</h3>
            {data.measured.length === 0 && (
              <p className="muted">Necesito más partidas analizadas para ver patrones.</p>
            )}
            {data.measured.map((m) => (
              <div key={m.kind} className="memory-item">
                <strong>{m.title}</strong>
                <p>{findingText(m.text)}</p>
              </div>
            ))}
          </div>
          <div className="memory-supposed">
            <h3>Lo que supongo yo</h3>
            {data.supposed.length === 0 && (
              <p className="muted">Todavía no tengo datos para suponer nada.</p>
            )}
            {data.supposed.map((s) => (
              <Supposed key={s.kind} user={user} supposition={s} onChange={reload} />
            ))}
          </div>
        </div>
      )}
    </section>
  );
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
