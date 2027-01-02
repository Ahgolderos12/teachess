import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";

/** Below this width the Teacher is a sheet opened from the bottom bar. */
export const NARROW = "(max-width: 900px)";
const MINIMIZED_KEY = "teachess.teacher.minimized";

interface MoveInView {
  gameId: number;
  ply: number;
}

/** The game on screen and how many of its errors there are to practise. */
interface GameInView {
  id: number;
  exercises: number;
}

/** The exercise on screen. `unsolved`: the Teacher must not give the answer away. */
export interface ExerciseInView {
  game_id: number;
  ply: number;
  unsolved: boolean;
}

interface TeacherContextValue {
  panelOpen: boolean;
  minimized: boolean; // the band over the exercises is reduced to the round button
  move: MoveInView | null; // the move on the board, if the screen shows one
  game: GameInView | null;
  setGame: (game: GameInView | null) => void;
  exercise: ExerciseInView | null;
  open: () => void;
  close: () => void;
  setMinimized: (minimized: boolean) => void;
  setMove: (move: MoveInView | null) => void;
  setExercise: (exercise: ExerciseInView | null) => void;
}

const TeacherContext = createContext<TeacherContextValue>({
  panelOpen: false,
  minimized: false,
  move: null,
  game: null,
  setGame: () => undefined,
  exercise: null,
  open: () => undefined,
  close: () => undefined,
  setMinimized: () => undefined,
  setMove: () => undefined,
  setExercise: () => undefined,
});

/** The Teacher follows the player through every screen: panel, button and what is in view. */
export function TeacherProvider({ children }: { children: ReactNode }) {
  const [panelOpen, setPanelOpen] = useState(false);
  const [minimized, setMinimizedState] = useState(readMinimized);
  const [move, setMove] = useState<MoveInView | null>(null);
  const [game, setGame] = useState<GameInView | null>(null);
  const [exercise, setExercise] = useState<ExerciseInView | null>(null);

  const open = useCallback(() => setPanelOpen(true), []);
  const close = useCallback(() => setPanelOpen(false), []);
  const setMinimized = useCallback((value: boolean) => {
    setMinimizedState(value);
    try {
      localStorage.setItem(MINIMIZED_KEY, value ? "1" : "0");
    } catch {
      // Private windows may refuse storage: the choice lasts until the page is closed.
    }
  }, []);

  const value = useMemo(
    () => ({
      panelOpen,
      minimized,
      move,
      game,
      setGame,
      exercise,
      open,
      close,
      setMinimized,
      setMove,
      setExercise,
    }),
    [panelOpen, minimized, move, game, exercise, open, close, setMinimized],
  );
  return <TeacherContext.Provider value={value}>{children}</TeacherContext.Provider>;
}

export const useTeacher = () => useContext(TeacherContext);

/** Tells the Teacher which move the screen shows; null when there is none to talk about. */
export function useTeacherMove(gameId: number, ply: number | null) {
  const { setMove } = useTeacher();
  useEffect(() => {
    setMove(ply ? { gameId, ply } : null);
    return () => setMove(null);
  }, [gameId, ply, setMove]);
}

/** Tells the Teacher which game is on screen. */
export function useTeacherGame(id: number, exercises: number) {
  const { setGame } = useTeacher();
  useEffect(() => {
    setGame({ id, exercises });
    return () => setGame(null);
  }, [id, exercises, setGame]);
}

/** Tells the Teacher which exercise the player is solving, for the questions they write. */
export function useTeacherExercise(gameId: number, ply: number, unsolved: boolean) {
  const { setExercise } = useTeacher();
  useEffect(() => {
    setExercise({ game_id: gameId, ply, unsolved });
    return () => setExercise(null);
  }, [gameId, ply, unsolved, setExercise]);
}

function readMinimized(): boolean {
  try {
    return localStorage.getItem(MINIMIZED_KEY) === "1";
  } catch {
    return false;
  }
}
