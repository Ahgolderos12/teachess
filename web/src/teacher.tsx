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

interface TeacherContextValue {
  panelOpen: boolean;
  minimized: boolean; // the band of Hoy is reduced to the round button
  move: MoveInView | null; // the move on the board, if the screen shows one
  open: () => void;
  close: () => void;
  setMinimized: (minimized: boolean) => void;
  setMove: (move: MoveInView | null) => void;
}

const TeacherContext = createContext<TeacherContextValue>({
  panelOpen: false,
  minimized: false,
  move: null,
  open: () => undefined,
  close: () => undefined,
  setMinimized: () => undefined,
  setMove: () => undefined,
});

/** The Teacher follows the player through every screen: panel, button and what is in view. */
export function TeacherProvider({ children }: { children: ReactNode }) {
  const [panelOpen, setPanelOpen] = useState(false);
  const [minimized, setMinimizedState] = useState(readMinimized);
  const [move, setMove] = useState<MoveInView | null>(null);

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
    () => ({ panelOpen, minimized, move, open, close, setMinimized, setMove }),
    [panelOpen, minimized, move, open, close, setMinimized],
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

function readMinimized(): boolean {
  try {
    return localStorage.getItem(MINIMIZED_KEY) === "1";
  } catch {
    return false;
  }
}
