import { formatNumber, PHASE_LABELS } from "../format";
import { useTeacher } from "../teacher";
import type { Today } from "../types";
import { DayTally, type Tally } from "./DayTally";
import { TeacherIcon } from "./TeacherIcon";

/** The Teacher greets the player at the top of the exercises; it can be reduced to the round button. */
export function TeacherBand({
  user,
  focus,
  pending,
  tally,
  week,
  streak,
}: {
  user: string;
  focus: Today["focus"];
  pending: boolean; // there is an exercise to solve
  tally: Tally;
  week: Today["week"];
  streak: number;
}) {
  const { open, setMinimized } = useTeacher();
  const rate = focus.phase && focus.by_phase[focus.phase].serious_per_100;
  const phase = focus.phase && PHASE_LABELS[focus.phase].toLowerCase();
  return (
    <section className="teacher-band teacher-band-today">
      <TeacherIcon />
      <div>
        <h2>
          Hola, {user}. {!pending ? "Por hoy hemos terminado." : phase ? `Hoy toca ${phase}.` : "Vamos con tus errores."}
        </h2>
        <p>
          {phase && pending && `Es donde más fallas: ${formatNumber(rate)} errores graves cada 100 jugadas. `}
          {pending
            ? "Empezamos por uno tuyo, y primero quiero saber qué pensabas."
            : "Si quieres saber algo de tus partidas, pregúntame."}
        </p>
        <div className="teacher-band-actions">
          <button type="button" className="button button-gold" onClick={open}>
            Preguntarle algo
          </button>
          <button type="button" className="button button-on-dark" onClick={() => setMinimized(true)}>
            Minimizar
          </button>
        </div>
      </div>
      <DayTally tally={tally} week={week} streak={streak} />
    </section>
  );
}
