import { useEffect, useState } from "react";

import { useSection } from "./sections";
import { useSyncFinished } from "./sync";
import type { Exercise, ExerciseAnswer } from "./types";

/** The exercises of the day, one at a time. Shared by their page and the Teacher's lesson. */
export function useDailyExercises(user: string) {
  const today = useSection("today", user);
  useSyncFinished(today.reload);
  // Pinned: a sync that changes the list must not swap the board mid-thought.
  const [exercise, setExercise] = useState<Exercise | null>(null);
  const [answered, setAnswered] = useState<ReadonlyMap<string, boolean>>(new Map());

  const exercises = today.data?.exercises ?? [];
  const pending = exercises.filter((e) => !answered.has(e.id));
  const first = pending[0];
  useEffect(() => {
    if (!exercise && first) setExercise(first);
  }, [exercise, first]);

  const done = today.data?.progress.done ?? 0;
  const solved = (today.data?.progress.solved ?? 0) + exercises.filter((e) => answered.get(e.id)).length;
  const answeredHere = exercises.length - pending.length;
  const number = done + answeredHere + (exercise && answered.has(exercise.id) ? 0 : 1);
  const total = Math.max(number, done + exercises.length);

  return {
    today,
    exercise,
    tally: { done: done + answeredHere, solved, total },
    position: `Ejercicio ${number} de ${total}`,
    answer: ({ solved: right }: ExerciseAnswer) => {
      // Only the first answer of the day counts.
      if (exercise) setAnswered((ids) => (ids.has(exercise.id) ? ids : new Map(ids).set(exercise.id, right)));
    },
    next: () => {
      const following = pending.find((e) => e.id !== exercise?.id);
      setExercise(following ?? null);
      if (!following) today.reload(); // the day is done: fetch how it went
    },
  };
}
