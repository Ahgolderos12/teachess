import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import { useNavigate } from "react-router-dom";

import { api } from "./api";
import { nextSyncPollMs, syncProgressKey } from "./format";
import { openNewGame } from "./opening";
import { useStatus } from "./status";
import type { SyncStatus } from "./types";

interface SyncContextValue {
  sync: SyncStatus | null;
  error: string | null;
  running: boolean;
  syncNow: (open?: boolean) => void; // `open`: if it brings one new game, go to it
  refresh: () => void; // look now: an analysis just left games to refine
}

const LIST_EVERY = 20; // games analysed in the background between two reloads of a whole list

const SyncContext = createContext<SyncContextValue>({
  sync: null,
  error: null,
  running: false,
  syncNow: () => undefined,
  refresh: () => undefined,
});

/** Polls the automatic sync once for the whole app: often while it runs, seldom otherwise. */
export function SyncProvider({ children }: { children: ReactNode }) {
  const { reload: reloadStatus } = useStatus();
  const [sync, setSync] = useState<SyncStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [polls, setPolls] = useState(0);

  const refresh = useCallback(
    () =>
      api
        .sync()
        .then((next) => {
          setSync(next);
          setError(null);
        })
        .catch((err: unknown) => setError(messageOf(err)))
        .finally(() => setPolls((n) => n + 1)),
    [],
  );

  useEffect(() => {
    const delay = polls === 0 ? 0 : nextSyncPollMs(sync, Date.now() / 1000);
    const timer = window.setTimeout(refresh, delay);
    return () => window.clearTimeout(timer);
    // `polls` changes after every answer, also after a failed one: that schedules the next poll.
  }, [polls, refresh]);

  const navigate = useNavigate();
  const askedFrom = useRef<string | null>(null); // the page where the player asked for new games
  const syncNow = useCallback((open = false) => {
    const page = open ? window.location.pathname : null;
    api
      .syncNow()
      .then(() => {
        askedFrom.current = page; // not before: the job known until now is the previous one
        refresh();
      })
      .catch((err: unknown) => setError(messageOf(err)));
  }, [refresh]);

  useKeyChange(syncProgressKey(sync, LIST_EVERY), reloadStatus);

  // The new game opens by itself, unless the player has gone elsewhere meanwhile.
  const job = sync?.job;
  useEffect(() => {
    if (!job || askedFrom.current === null) return;
    const stayed = askedFrom.current === window.location.pathname;
    const ended = job.status === "done" || job.status === "error";
    if (job.game_id === null && !ended) return;
    askedFrom.current = null;
    if (job.game_id !== null && stayed) openNewGame(navigate, job.game_id, job);
  }, [job, navigate]);

  const running = sync?.job?.status === "running" || sync?.job?.status === "queued";
  return (
    <SyncContext.Provider value={{ sync, error, running, syncNow, refresh }}>
      {children}
    </SyncContext.Provider>
  );
}

export const useSync = () => useContext(SyncContext);

/** Calls `onProgress` whenever a game is imported, analysed or refined, or the sync ends. */
export function useSyncProgress(onProgress: () => void) {
  useKeyChange(syncProgressKey(useSync().sync), onProgress);
}

/** The same for a page with every game: less often while there is a long queue. */
export function useSyncListProgress(onProgress: () => void) {
  useKeyChange(syncProgressKey(useSync().sync, LIST_EVERY), onProgress);
}

/** Calls `onNewData` when a sync ends with something new, and when the last game is refined. */
export function useSyncFinished(onNewData: () => void) {
  const { sync } = useSync();
  const job = sync?.job;
  const changed = job?.status === "done" && Boolean(job.result?.new || job.result?.analyzed);
  useKeyChange(sync && (changed ? job.id : ""), () => {
    if (changed) onNewData();
  });
  const refining = Boolean(sync?.refining);
  useKeyChange(sync && String(refining), () => {
    if (!refining) onNewData();
  });
}

/** Runs `onChange` when a known (non-null) key becomes a different one. */
function useKeyChange(key: string | null, onChange: () => void) {
  const previous = useRef<string | null>(null);
  const callback = useRef(onChange);
  callback.current = onChange;
  useEffect(() => {
    const before = previous.current;
    previous.current = key;
    if (before !== null && key !== null && before !== key) callback.current();
  }, [key]);
}

function messageOf(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
