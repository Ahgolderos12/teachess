import type { Today } from "../types";

export interface Tally {
  done: number;
  solved: number;
  total: number;
}

const DAYS = ["D", "L", "M", "X", "J", "V", "S"];

/** How today's exercises go and which days of the last week had some. */
export function DayTally({ tally, week, streak }: { tally: Tally; week: Today["week"]; streak: number }) {
  const { done, solved, total } = tally;
  const doneToday = (day: { done: number }, i: number) => day.done > 0 || (i === week.length - 1 && done > 0);
  // The stored streak only counts today if it was loaded after the first answer.
  const days = streak + (done > 0 && week.at(-1)?.done === 0 ? 1 : 0);
  return (
    <div className="day-tally">
      {total > 0 && (
        <div>
          <p>
            <strong>
              {done} de {total}
            </strong>{" "}
            {done > 0 ? `ejercicios, ${solved} a la primera` : "ejercicios hoy"}
          </p>
          <div className="day-steps" aria-hidden="true">
            {Array.from({ length: total }, (_, i) => (
              <span key={i} className={i < solved ? "day-step-solved" : i < done ? "day-step-failed" : ""} />
            ))}
          </div>
        </div>
      )}
      <div>
        <p>
          {days > 1 ? (
            <>
              <strong>{days} días</strong> seguidos entrenando
            </>
          ) : (
            "Tu última semana"
          )}
        </p>
        <ol className="week-days">
          {week.map((day, i) => {
            const trained = doneToday(day, i);
            const date = new Date(`${day.day}T12:00`);
            return (
              <li key={day.day} className={trained ? "week-day-done" : undefined}>
                <span aria-hidden="true">{DAYS[date.getDay()]}</span>
                <span className="sr-only">
                  {date.toLocaleDateString("es-ES", { weekday: "long" })}: {trained ? "entrenaste" : "sin entrenar"}
                </span>
              </li>
            );
          })}
        </ol>
      </div>
    </div>
  );
}
