/** The page's side of the Teachess that runs in the browser (`npm run build:browser`). */
import { SHARED } from "./shared";
import type { Answer, Ask, Stage } from "./protocol";

export const IN_BROWSER = import.meta.env.MODE === "browser";

export type Opening = { stage: Stage } | { failed: string };
type Reply = Extract<Answer, { type: "reply" }>;
type WithoutId<T> = T extends { id: number } ? Omit<T, "id"> : never;

let worker: Worker | null = null;
let opening: Opening = { stage: "loading" };
let lastId = 0;
const listeners = new Set<() => void>();
const waiting = new Map<number, { resolve: (reply: Reply) => void; reject: (error: Error) => void }>();

export const getOpening = () => opening;

export function onOpening(listener: () => void) {
  start();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function setOpening(next: Opening) {
  opening = next;
  listeners.forEach((listener) => listener());
}

function start(): Worker {
  if (worker) return worker;
  worker = new Worker(new URL("./worker.ts", import.meta.url), {
    type: "module",
    name: SHARED ? "guest" : "",
  });
  worker.onerror = (event) => setOpening({ failed: event.message || "El navegador no lo admite." });
  worker.onmessage = ({ data }: MessageEvent<Answer>) => {
    if (data.type === "stage") setOpening({ stage: data.stage });
    else if (data.type === "failed") setOpening({ failed: data.error });
    else {
      const asked = waiting.get(data.id);
      waiting.delete(data.id);
      if (data.type === "reply") asked?.resolve(data);
      else asked?.reject(new Error(data.error));
    }
  };
  return worker;
}

function ask(message: WithoutId<Ask>): Promise<Reply> {
  const id = ++lastId;
  return new Promise((resolve, reject) => {
    waiting.set(id, { resolve, reject });
    start().postMessage({ ...message, id });
  });
}

/** `fetch` for the paths of the API, answered by the worker. */
export async function localFetch(path: string, init?: RequestInit): Promise<Response> {
  try {
    const { status, body } = await ask({
      type: "request",
      method: init?.method ?? "GET",
      path,
      body: typeof init?.body === "string" ? init.body : null,
    });
    return new Response(body as string, { status });
  } catch (error) {
    const detail = `Teachess ha fallado: ${error instanceof Error ? error.message : String(error)}`;
    return new Response(JSON.stringify({ detail }), { status: 500 });
  }
}

async function downloadCopy(): Promise<Blob> {
  const { body } = await ask({ type: "copy" });
  return new Blob([body as Uint8Array<ArrayBuffer>], { type: "application/vnd.sqlite3" });
}

export async function saveCopy(): Promise<void> {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(await downloadCopy());
  link.download = `teachess-${new Date().toISOString().slice(0, 10)}.sqlite`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
}

export async function restoreCopy(file: File): Promise<void> {
  await ask({ type: "restore", data: new Uint8Array(await file.arrayBuffer()) });
}

/** Ask the browser not to delete the games when it runs short of space. */
export function keepData() {
  void navigator.storage?.persist?.().catch(() => undefined);
}
