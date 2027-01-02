import { IN_BROWSER, localFetch } from "./local/client";
import type {
  AnalysisResult,
  CoachEvent,
  Color,
  Diagnosis,
  ExerciseAnswer,
  GameDetail,
  GameExercises,
  GameInsights,
  GameList,
  GeneralQuestion,
  Goal,
  ImportResult,
  Job,
  LatestLesson,
  LiveAnalysis,
  MoveEvaluation,
  MoveQuestions,
  OpeningList,
  OpeningTree,
  PastedGame,
  Platform,
  PlayerMemory,
  PlayerStats,
  PositionEvaluation,
  Preferences,
  Session,
  Status,
  SyncResult,
  SyncStatus,
  TeacherAI,
  TeacherAnswer,
  TeacherInfo,
  Today,
  UpdateStatus,
} from "./types";

const send = (path: string, init: RequestInit) =>
  IN_BROWSER ? localFetch(path, init) : fetch(path, init);

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

/** Human-readable message from a FastAPI error body (`detail` string or validation list). */
export function errorMessage(body: unknown, status: number): string {
  if (body && typeof body === "object" && "detail" in body) {
    const detail = (body as { detail: unknown }).detail;
    if (typeof detail === "string") return detail;
    if (Array.isArray(detail)) {
      const messages = detail
        .map((item) => (item && typeof item === "object" && "msg" in item ? String(item.msg) : ""))
        .filter(Boolean);
      if (messages.length) return messages.join(" · ");
    }
  }
  return `Error del servidor (${status}).`;
}

const SIGNED_OUT = "teachess:signed-out";

/** Calls `listener` when the server says there is no session any more. Returns how to stop. */
export function onSignedOut(listener: () => void): () => void {
  window.addEventListener(SIGNED_OUT, listener);
  return () => window.removeEventListener(SIGNED_OUT, listener);
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await send(path, {
      ...init,
      headers: { "Content-Type": "application/json", ...init?.headers },
    });
  } catch {
    throw new ApiError("No hay conexión con Teachess. ¿Sigue abierta su ventana?", 0);
  }
  const body: unknown = await response.json().catch(() => null);
  if (response.status === 401 && path !== "/api/auth/login") window.dispatchEvent(new Event(SIGNED_OUT));
  if (!response.ok) throw new ApiError(errorMessage(body, response.status), response.status);
  return body as T;
}

const post = <T>(path: string, data: unknown) =>
  request<T>(path, { method: "POST", body: JSON.stringify(data) });

const put = <T>(path: string, data: unknown) =>
  request<T>(path, { method: "PUT", body: JSON.stringify(data) });

export const api = {
  session: () => request<Session>("/api/auth/me"),
  signIn: (username: string, password: string) =>
    post<Session>("/api/auth/login", { username, password }),
  signUp: (body: {
    invitation: string;
    username: string;
    password: string;
    chesscom: string;
    lichess: string;
  }) => post<Session>("/api/auth/signup", body),
  signOut: () => post<Session>("/api/auth/logout", {}),
  setPlayers: (chesscom: string, lichess: string) =>
    put<Session>("/api/auth/players", { chesscom, lichess }),
  /** Whose games to download, in a Teachess without accounts. It starts a sync. */
  setLocalPlayers: (chesscom: string, lichess: string) =>
    put<unknown>("/api/players", { chesscom, lichess }),
  updateStatus: () => request<UpdateStatus>("/api/update"),
  update: () => post<UpdateStatus>("/api/update", {}),
  changePassword: (current: string, next: string) =>
    post<Session>("/api/auth/password", { current, new: next }),
  invite: () => post<{ url: string }>("/api/auth/invitations", {}).then((r) => r.url),
  accounts: () =>
    request<{ accounts: { username: string }[] }>("/api/auth/accounts").then((r) => r.accounts),
  deleteAccount: (username: string) =>
    request<unknown>(`/api/auth/accounts/${encodeURIComponent(username)}`, { method: "DELETE" }),
  status: () => request<Status>("/api/status"),
  avatar: (user: string) => request<{ url: string | null }>(`/api/users/${encodeURIComponent(user)}/avatar`),
  goal: (user: string) => request<{ goal: Goal | null }>(`/api/users/${encodeURIComponent(user)}/goal`),
  setGoal: (user: string, goal: Omit<Goal, "set_at">) =>
    put<{ goal: Goal }>(`/api/users/${encodeURIComponent(user)}/goal`, goal),
  deleteGoal: (user: string) =>
    request<unknown>(`/api/users/${encodeURIComponent(user)}/goal`, { method: "DELETE" }),
  setPreferences: (changed: Partial<Preferences>) => put<Preferences>("/api/preferences", changed),
  games: (user?: string) =>
    request<GameList>(user ? `/api/games?user=${encodeURIComponent(user)}` : "/api/games"),
  game: (id: number) => request<GameDetail>(`/api/games/${id}`),
  /** What is known of a game being analysed, beyond the move `after`. */
  liveAnalysis: (id: number, after: number) => request<LiveAnalysis>(`/api/games/${id}/live?after=${after}`),
  /** Only for games imported by hand, like `deleteGame`. */
  setPlayer: (id: number, color: Color) => put<unknown>(`/api/games/${id}/player`, { color }),
  deleteGame: (id: number) => request<unknown>(`/api/games/${id}`, { method: "DELETE" }),
  setFavorite: (id: number, favorite: boolean) => put<unknown>(`/api/games/${id}/favorite`, { favorite }),
  /** The analysis as an address that anyone can open. */
  gameLink: (id: number) => request<{ url: string }>(`/api/games/${id}/link`).then((r) => r.url),
  /** Only in the page that opens those links (local/shared.ts). */
  openShared: (data: string) => post<{ game_id: number }>("/api/shared", { data }),
  lesson: (user: string) => request<LatestLesson>(`/api/users/${encodeURIComponent(user)}/lesson`),
  gameInsights: (id: number) => request<GameInsights>(`/api/games/${id}/insights`),
  openingTree: (user: string, color: Color, query = "") =>
    request<OpeningTree>(
      `/api/users/${encodeURIComponent(user)}/openings/tree/${color}${query ? `?${query}` : ""}`,
    ),
  openings: (user: string, query = "") =>
    request<OpeningList>(`/api/users/${encodeURIComponent(user)}/openings${query ? `?${query}` : ""}`),
  gameExercises: (id: number) => request<GameExercises>(`/api/games/${id}/exercises`),
  stats: (user: string, query = "") =>
    request<PlayerStats>(`/api/users/${encodeURIComponent(user)}/stats${query ? `?${query}` : ""}`),
  diagnosis: (user: string) =>
    request<Diagnosis>(`/api/users/${encodeURIComponent(user)}/diagnosis`),
  today: (user: string) => request<Today>(`/api/users/${encodeURIComponent(user)}/today`),
  memory: (user: string) => request<PlayerMemory>(`/api/users/${encodeURIComponent(user)}/memory`),
  saveThought: (gameId: number, ply: number, text: string) =>
    put<{ text: string }>(`/api/games/${gameId}/thoughts/${ply}`, { text }),
  deleteThought: (gameId: number, ply: number) =>
    request<{ deleted: boolean }>(`/api/games/${gameId}/thoughts/${ply}`, { method: "DELETE" }),
  /** `agrees` null: forget what the player answered. */
  judgeSupposition: (user: string, kind: string, agrees: boolean | null) =>
    put<unknown>(`/api/users/${encodeURIComponent(user)}/suppositions/${kind}`, { agrees }),
  generalQuestions: (user: string) =>
    request<{ questions: GeneralQuestion[] }>(
      `/api/users/${encodeURIComponent(user)}/questions`,
    ).then((r) => r.questions),
  moveQuestions: (gameId: number, ply: number) =>
    request<MoveQuestions>(`/api/games/${gameId}/moves/${ply}/questions`),
  answerQuestion: (gameId: number, ply: number, question: string) =>
    request<TeacherAnswer>(`/api/games/${gameId}/moves/${ply}/questions/${question}`),
  sync: () => request<SyncStatus>("/api/sync"),
  teacher: () => request<TeacherInfo>("/api/teacher"),
  chooseTeacher: (ai: TeacherAI) =>
    request<TeacherInfo>("/api/teacher", { method: "PUT", body: JSON.stringify({ ai }) }),
  connectTeacher: (callbackUrl?: string) =>
    post<{ url: string; verifier?: string }>("/api/teacher/connection", {
      callback_url: callbackUrl,
    }),
  finishTeacherConnection: (code: string, verifier: string) =>
    post<TeacherInfo>("/api/teacher/connection/code", { code, verifier }),
  disconnectTeacher: () => request<unknown>("/api/teacher/connection", { method: "DELETE" }),
  createTeacherChat: () => post<{ chat_id: string }>("/api/teacher/chats", {}),
  syncNow: () => post<Job<SyncResult>>("/api/sync", {}),
  job: <R>(id: string) => request<Job<R>>(`/api/jobs/${encodeURIComponent(id)}`),
  startImport: (body: {
    platform: Platform;
    user?: string;
    max_games?: number;
    pgn?: string;
    color?: Color | null;
    analyze?: boolean;
  }) => post<Job<ImportResult>>("/api/imports", body),
  /** The PGN of a game just played, or its Chess.com link. */
  pasteGame: (text: string) => post<PastedGame>("/api/games/paste", { text }),
  startAnalysis: (body: { game_id?: number; user?: string; reanalyze?: boolean }) =>
    post<Job<AnalysisResult>>("/api/analyses", body),
  evaluate: (fen: string, gameId?: number, quick = false) =>
    post<PositionEvaluation>("/api/engine/evaluate", { fen, game_id: gameId ?? null, quick }),
  /** What stops a position from being analysed; empty if nothing does. */
  checkPosition: (fen: string) =>
    post<{ problems: string[] }>("/api/positions/check", { fen }).then((r) => r.problems),
  /** `quick`: a shallow answer at once, to be followed by the full one. */
  evaluateMove: (fen: string, move: string, gameId?: number, quick = false) =>
    post<MoveEvaluation>("/api/engine/move", { fen, move, game_id: gameId ?? null, quick }),
  /** `move` null: the player asked for the solution. */
  answerExercise: (gameId: number, ply: number, move: string | null) =>
    post<ExerciseAnswer>("/api/exercises/answers", { game_id: gameId, ply, move }),
  createCoachSession: (gameId: number) =>
    post<{ session_id: string }>("/api/coach/sessions", { game_id: gameId }),
};

/** Parse a chunk buffer of Server-Sent Events; returns complete events and the remainder. */
export function parseSse(buffer: string): { events: CoachEvent[]; rest: string } {
  const events: CoachEvent[] = [];
  const blocks = buffer.split("\n\n");
  const rest = blocks.pop() ?? "";
  for (const block of blocks) {
    const data = block
      .split("\n")
      .filter((line) => line.startsWith("data: "))
      .map((line) => line.slice(6))
      .join("\n");
    if (!data) continue;
    try {
      events.push(JSON.parse(data) as CoachEvent);
    } catch {
      // Ignore malformed events instead of breaking the chat.
    }
  }
  return { events, rest };
}

/** Send a question to the paid coach and stream its answer event by event. */
export const askCoach = (sessionId: string, text: string, onEvent: (event: CoachEvent) => void) =>
  streamAnswer(`/api/coach/sessions/${encodeURIComponent(sessionId)}/messages`, { text }, onEvent);

/** The same with the Teacher, who also gets the move on screen. */
export const askTeacher = (
  chatId: string,
  text: string,
  screen: { game_id: number; ply: number; unsolved?: boolean } | null,
  onEvent: (event: CoachEvent) => void,
) =>
  streamAnswer(
    `/api/teacher/chats/${encodeURIComponent(chatId)}/messages`,
    { text, screen },
    onEvent,
  );

async function streamAnswer(
  path: string,
  body: unknown,
  onEvent: (event: CoachEvent) => void,
): Promise<void> {
  const response = await send(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!response.ok || !response.body) {
    const problem: unknown = await response.json().catch(() => null);
    throw new ApiError(errorMessage(problem, response.status), response.status);
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const parsed = parseSse(buffer);
    buffer = parsed.rest;
    parsed.events.forEach(onEvent);
  }
  parseSse(buffer + "\n\n").events.forEach(onEvent);
}
