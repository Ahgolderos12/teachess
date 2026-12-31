import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import { useNavigate } from "react-router-dom";

import { api, askTeacher } from "./api";
import { IN_BROWSER } from "./local/client";
import { comeBack } from "./local/signIn";
import { useStatus } from "./status";
import { useTeacher } from "./teacher";
import type { CoachEvent, TeacherBoard, TeacherInfo } from "./types";

export type AnswerPart =
  | { kind: "text"; text: string }
  | { kind: "board"; board: TeacherBoard };

export interface ChatTurn {
  asked: string; // as the player sees it
  parts: AnswerPart[];
  tool: string | null; // what the Teacher is looking up right now
  error: string | null;
  done: boolean;
}

/** The turn after one more event of the answer. */
export function follow(turn: ChatTurn, event: CoachEvent): ChatTurn {
  switch (event.type) {
    case "text": {
      const last = turn.parts[turn.parts.length - 1];
      const parts: AnswerPart[] =
        last?.kind === "text"
          ? [...turn.parts.slice(0, -1), { kind: "text", text: last.text + event.text }]
          : [...turn.parts, { kind: "text", text: event.text.trimStart() }];
      return { ...turn, parts, tool: null };
    }
    case "tool":
      return { ...turn, tool: event.name };
    case "board":
      return event.board
        ? { ...turn, tool: null, parts: [...turn.parts, { kind: "board", board: event.board }] }
        : turn;
    case "error":
      return { ...turn, tool: null, error: event.message };
    case "done":
      return { ...turn, tool: null };
  }
}

interface TeacherChatValue {
  available: boolean | null; // null while it is being checked
  enabled: boolean; // false where there can be no AI: a published Teachess
  ai: TeacherInfo["ai"];
  choices: TeacherInfo["choices"];
  /** Changing who answers starts another conversation: the new one has not heard this one. */
  choose: (ai: TeacherInfo["ai"]) => Promise<void>;
  /** Look again at who can answer: after connecting or disconnecting it. */
  refresh: () => void;
  turns: ChatTurn[];
  busy: boolean;
  /** `shown`: the message as the player sees it. `alone`: without what is on screen. */
  send: (text: string, options?: { shown?: string; alone?: boolean }) => void;
  restart: () => void;
}

const TeacherChatContext = createContext<TeacherChatValue>({
  available: null,
  enabled: false,
  ai: "claude",
  choices: [],
  choose: () => Promise.resolve(),
  refresh: () => undefined,
  turns: [],
  busy: false,
  send: () => undefined,
  restart: () => undefined,
});

/** One conversation for the whole app: it goes on when the panel closes or the page changes. */
export function TeacherChatProvider({ children }: { children: ReactNode }) {
  const { status } = useStatus();
  const { move, exercise } = useTeacher();
  const navigate = useRef(useNavigate()); // the first one: a new one comes with every page
  const [info, setInfo] = useState<TeacherInfo | null>(null);
  const [turns, setTurns] = useState<ChatTurn[]>([]);
  const [busy, setBusy] = useState(false);
  const chat = useRef<string | null>(null);
  const current = useRef(0); // grows with each new conversation: late answers are dropped

  const ready = status !== null;
  const refresh = useCallback(() => {
    api
      .teacher()
      .then(setInfo)
      .catch(() => setInfo({ enabled: false, available: false, ai: "claude", choices: [] }));
  }, []);
  useEffect(() => {
    if (!ready) return;
    if (!IN_BROWSER) return refresh();
    void comeBack().then((connected) => {
      refresh();
      if (connected !== null) navigate.current(`/teacher?ia=${connected ? "conectada" : "error"}`);
    });
  }, [ready, refresh]);

  const screen = useMemo(
    () => exercise ?? (move && { game_id: move.gameId, ply: move.ply }),
    [exercise, move],
  );

  const send = useCallback<TeacherChatValue["send"]>(
    (text, { shown = text, alone = false } = {}) => {
      if (busy) return;
      const mine = current.current;
      const settle = (change: (turn: ChatTurn) => ChatTurn) => {
        if (current.current !== mine) return;
        setTurns((all) => [...all.slice(0, -1), change(all[all.length - 1]!)]);
      };
      setBusy(true);
      setTurns((all) => [...all, { asked: shown, parts: [], tool: null, error: null, done: false }]);
      void (async () => {
        try {
          const id = chat.current ?? (await api.createTeacherChat()).chat_id;
          if (current.current !== mine) return;
          chat.current = id;
          await askTeacher(id, text, alone ? null : screen, (event) => {
            settle((turn) => follow(turn, event));
            if (event.type === "error") refresh(); // the connection may have been lost
          });
        } catch (err) {
          if (current.current === mine) chat.current = null; // the next message starts afresh
          settle((turn) => ({ ...turn, error: err instanceof Error ? err.message : String(err) }));
        } finally {
          settle((turn) => ({ ...turn, tool: null, done: true }));
          if (current.current === mine) setBusy(false);
        }
      })();
    },
    [busy, screen, refresh],
  );

  const restart = useCallback(() => {
    current.current += 1;
    chat.current = null;
    setTurns([]);
    setBusy(false);
  }, []);

  const choose = useCallback(
    async (ai: TeacherInfo["ai"]) => {
      setInfo(await api.chooseTeacher(ai));
      restart();
    },
    [restart],
  );

  const value = useMemo(
    () => ({
      available: info?.available ?? null,
      enabled: info?.enabled ?? false,
      ai: info?.ai ?? "claude",
      choices: info?.choices ?? [],
      choose,
      refresh,
      turns,
      busy,
      send,
      restart,
    }),
    [info, choose, refresh, turns, busy, send, restart],
  );
  return <TeacherChatContext.Provider value={value}>{children}</TeacherChatContext.Provider>;
}

export const useTeacherChat = () => useContext(TeacherChatContext);
