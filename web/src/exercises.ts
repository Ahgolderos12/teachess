import { useEffect, useState } from "react";

import { api } from "./api";
import { useAsync } from "./hooks";
import { useSyncFinished } from "./sync";
import type { Exercise } from "./types";

/** The exercises of the day, one at a time. Shared by Hoy and the Teacher's lesson. */
export function useDailyExercises(user: string) {
  const today = useAsync(() => api.today(user), [user]);
  useSyncFinished(today.reload);
  // Pinned: a sync that changes the list must not swap the board mid-thought.
  const [exercise, setExercise] = useState<Exercise | null>(null);
  const [answered, setAnswered] = useState<ReadonlySet<string>>(new Set());

  const exercises = today.data?.exercises ?? [];
  const pending = exercises.filter((e) => !answered.has(e.id));
  const first = pending[0];
  useEffect(() => {
    if (!exercise && first) setExercise(first);
  }, [exercise, first]);

  const done = today.data?.progress.done ?? 0;
  const answeredHere = exercises.length - pending.length;
  const number = done + answeredHere + (exercise && answered.has(exercise.id) ? 0 : 1);
  const total = Math.max(number, done + exercises.length);

  return {
    today,
    exercise,
    position: `Ejercicio ${number} de ${total}`,
    answer: () => {
      if (exercise) setAnswered((ids) => new Set(ids).add(exercise.id));
    },
    next: () => {
      const following = pending.find((e) => e.id !== exercise?.id);
      setExercise(following ?? null);
      if (!following) today.reload(); // the day is done: fetch how it went
    },
  };
}
