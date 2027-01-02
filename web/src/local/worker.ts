/// <reference lib="webworker" />
/**
 * Teachess without a server: its Python program (`src/teachess/browser.py`) runs here with
 * Pyodide. This side gives it Stockfish, downloads and a disk that lasts between visits.
 */
import { type EvaluationRequest, EnginePool, poolSize } from "./engines";
import type { Answer, Ask, Stage } from "./protocol";

const scope = self as unknown as DedicatedWorkerGlobalScope;
const RUNTIME = new URL(`${import.meta.env.BASE_URL}runtime/${import.meta.env.VITE_RUNTIME}/`, scope.location.origin);
/** Only to see the game of a link: nothing is read from the browser's storage nor kept there. */
const GUEST = scope.name === "guest";
const DISK = GUEST ? "/tmp/guest" : "/data";
const DATABASE = `${DISK}/teachess.sqlite`;
const SAVE_EVERY_MS = 5_000;
const ANSWER_TIMEOUT_MS = 120_000; // the Teacher's AI thinks before it writes

interface Download {
  url: string;
  accept: string;
  body?: string;
  authorization?: string;
}

interface Reply {
  toJs(): [number, string];
  destroy(): void;
}

interface Program {
  request(method: string, path: string, body?: string): Promise<Reply>;
  start(): Promise<void>;
  stop(): Promise<void>;
}

interface FileSystem {
  filesystems: { IDBFS: unknown };
  mkdirTree(path: string): void;
  mount(type: unknown, options: object, path: string): void;
  syncfs(fromStorage: boolean, done: (error: unknown) => void): void;
  readFile(path: string): Uint8Array;
  writeFile(path: string, data: Uint8Array): void;
}

interface Pyodide {
  FS: FileSystem;
  globals: { get(name: string): unknown; set(name: string, value: unknown): void };
  unpackArchive(data: ArrayBuffer, format: string, options: { extractDir: string }): void;
  runPythonAsync(code: string): Promise<unknown>;
}

const send = (answer: Answer) => scope.postMessage(answer);
const stage = (name: Stage) => send({ type: "stage", stage: name });

/** One tab at a time: two copies of the database would overwrite each other. */
function onlyTab(): Promise<void> {
  if (!navigator.locks) return Promise.resolve();
  return new Promise((resolve) => {
    const hold = () => {
      resolve();
      return new Promise<never>(() => undefined); // until this tab closes
    };
    void navigator.locks.request("teachess", { ifAvailable: true }, (lock) => {
      if (lock) return hold();
      stage("waiting");
      void navigator.locks.request("teachess", hold);
      return undefined;
    });
  });
}

const engines = new EnginePool(
  new URL("stockfish.js", RUNTIME).href,
  poolSize(navigator.hardwareConcurrency),
);

const host = {
  evaluate: async (request: string) =>
    JSON.stringify(await engines.evaluate(JSON.parse(request) as EvaluationRequest)),
  download: async (request: string) => {
    const { url, accept, body, authorization } = JSON.parse(request) as Download;
    const response = await fetch(
      url,
      body
        ? {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              ...(authorization && { Authorization: authorization }),
            },
            body,
            credentials: "omit",
            signal: AbortSignal.timeout(ANSWER_TIMEOUT_MS),
          }
        : { headers: { Accept: accept }, credentials: "omit" },
    );
    return JSON.stringify({ status: response.status, body: await response.text() });
  },
};

/** Copies the database to the browser's storage, one copy at a time. */
class Disk {
  private saving: Promise<void> | null = null;
  private again = false;

  constructor(private readonly fs: FileSystem) {}

  sync(fromStorage: boolean): Promise<void> {
    return new Promise((resolve, reject) =>
      this.fs.syncfs(fromStorage, (error) => (error ? reject(error) : resolve())),
    );
  }

  save(): Promise<void> {
    if (this.saving) {
      this.again = true;
      return this.saving;
    }
    this.saving = (async () => {
      do {
        this.again = false;
        await this.sync(false);
      } while (this.again);
    })().finally(() => (this.saving = null));
    return this.saving;
  }
}

async function open() {
  if (!GUEST) await onlyTab();
  stage("loading");
  const [{ loadPyodide }, archive] = await Promise.all([
    import(/* @vite-ignore */ new URL("pyodide.mjs", RUNTIME).href) as Promise<{
      loadPyodide(options: { indexURL: string }): Promise<Pyodide>;
    }>,
    fetch(new URL("teachess.zip", RUNTIME)).then((response) => {
      if (!response.ok) throw new Error(`No se pudo descargar Teachess (${response.status}).`);
      return response.arrayBuffer();
    }),
  ]);
  const python = await loadPyodide({ indexURL: RUNTIME.href });
  python.unpackArchive(archive, "zip", { extractDir: "/app" });
  python.FS.mkdirTree(DISK);
  if (!GUEST) python.FS.mount(python.FS.filesystems.IDBFS, {}, DISK);
  const disk = new Disk(python.FS);
  if (!GUEST) await disk.sync(true);

  python.globals.set("page", host);
  const program = (await python.runPythonAsync(`
import sys
sys.path.insert(0, "/app")
from pathlib import Path
from teachess.browser import Runtime, check_copy
Runtime(page, Path("${DATABASE}"), guest=${GUEST ? "True" : "False"})
`)) as Program;
  await program.start();
  if (!GUEST) setInterval(() => void disk.save().catch(console.error), SAVE_EVERY_MS);
  return { python, disk, program };
}

const opened = open();
opened.then(
  () => stage("ready"),
  (error: unknown) => {
    console.error(error);
    send({ type: "failed", error: error instanceof Error ? error.message : String(error) });
  },
);

async function answer(ask: Ask) {
  const { python, disk, program } = await opened;
  if (ask.type === "request") {
    // In Python `undefined` is None, but `null` is not.
    const reply = await program.request(ask.method, ask.path, ask.body ?? undefined);
    const [status, body] = reply.toJs();
    reply.destroy();
    if (ask.method !== "GET" && !GUEST) void disk.save().catch(console.error);
    return { status, body };
  }
  if (ask.type === "copy") return { status: 200, body: python.FS.readFile(DATABASE) };

  python.globals.set("copy", ask.data);
  await python.runPythonAsync(`check_copy(copy.to_bytes(), Path("/tmp/copy.sqlite"))`);
  await program.stop();
  python.FS.writeFile(DATABASE, ask.data);
  await disk.save();
  return { status: 200, body: "" };
}

scope.onmessage = ({ data: ask }: MessageEvent<Ask>) => {
  answer(ask).then(
    ({ status, body }) => send({ type: "reply", id: ask.id, status, body }),
    (error: unknown) => send({ type: "error", id: ask.id, error: lastLine(error) }),
  );
};

/** What a Python traceback says at the end. */
function lastLine(error: unknown): string {
  const lines = String(error instanceof Error ? error.message : error).trim().split("\n");
  return (lines.at(-1) ?? "").replace(/^\w+(Error|Exception): /, "");
}
