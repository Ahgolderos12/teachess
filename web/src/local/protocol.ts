/** Messages between the page and the worker that runs Teachess. */

export type Ask =
  | { type: "request"; id: number; method: string; path: string; body: string | null }
  | { type: "copy"; id: number }
  | { type: "restore"; id: number; data: Uint8Array };

export type Answer =
  | { type: "stage"; stage: Stage }
  | { type: "failed"; error: string }
  | { type: "reply"; id: number; status: number; body: string | Uint8Array }
  | { type: "error"; id: number; error: string };

/** `waiting`: Teachess is open in another tab. */
export type Stage = "waiting" | "loading" | "ready";
