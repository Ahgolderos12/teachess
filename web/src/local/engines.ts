/** Stockfish engines, each in its own worker, that share out the positions to evaluate. */

export interface Line {
  depth: number;
  cp: number | null; // for the side to move
  mate: number | null;
  pv: string[];
}

export interface EvaluationRequest {
  positions: string[]; // UCI commands: "position fen … moves …"
  depth: number;
}

const LINES = 2; // like ENGINE_LINES in engine/models.py
const HASH_MB = 16;
const MOVE_TIME_MS = 5_000; // the depth is what counts; this only stops an endless position
const SILENCE_MS = 60_000; // an engine that says nothing for this long is broken

/** The engine's final lines (best first) from everything it said about a position. */
export function parseLines(output: readonly string[]): Line[] {
  const lines = new Map<number, Line>();
  for (const text of output) {
    // Bounds are guesses of an unfinished search: the exact score comes later.
    if (!text.startsWith("info ") || / (lower|upper)bound/.test(text)) continue;
    const depth = text.match(/ depth (\d+)/)?.[1];
    const score = text.match(/ score (cp|mate) (-?\d+)/);
    const pv = text.match(/ pv (.+)$/)?.[1];
    if (!depth || !score || !pv) continue;
    const value = Number(score[2]);
    lines.set(Number(text.match(/ multipv (\d+)/)?.[1] ?? 1), {
      depth: Number(depth),
      cp: score[1] === "cp" ? value : null,
      mate: score[1] === "mate" ? value : null,
      pv: pv.trim().split(/\s+/),
    });
  }
  return [...lines.entries()].sort(([a], [b]) => a - b).map(([, line]) => line);
}

class Engine {
  private readonly worker: Worker;
  private onLine: (line: string) => void = () => undefined;
  private onFailure: (error: Error) => void = () => undefined;
  private readonly ready: Promise<string[]>;

  constructor(url: string) {
    this.worker = new Worker(url);
    this.worker.onmessage = ({ data }: MessageEvent<unknown>) => {
      for (const line of String(data).split("\n")) this.onLine(line.trim());
    };
    this.worker.onerror = (event) => this.onFailure(new Error(event.message || "no ha arrancado"));
    this.ready = this.ask(
      ["uci", `setoption name Hash value ${HASH_MB}`, `setoption name MultiPV value ${LINES}`, "isready"],
      "readyok",
    );
    this.ready.catch(() => undefined); // whoever asks for the first evaluation hears of it
  }

  async evaluate({ positions, depth }: EvaluationRequest): Promise<Line[][]> {
    await this.ready;
    const answers: Line[][] = [];
    for (const position of positions) {
      const go = `go depth ${depth} movetime ${MOVE_TIME_MS}`;
      answers.push(parseLines(await this.ask([position, go], "bestmove")));
    }
    return answers;
  }

  close() {
    this.worker.terminate();
  }

  /** Send some commands and collect what it says until a line that begins with `last`. */
  private ask(commands: string[], last: string): Promise<string[]> {
    return new Promise((resolve, reject) => {
      const said: string[] = [];
      const fail = (error: Error) => {
        clearTimeout(timer);
        reject(error);
      };
      const timer = setTimeout(() => fail(new Error("no responde")), SILENCE_MS);
      this.onFailure = fail;
      this.onLine = (line) => {
        said.push(line);
        if (!line.startsWith(last)) return;
        clearTimeout(timer);
        resolve(said);
      };
      commands.forEach((command) => this.worker.postMessage(command));
    });
  }
}

interface Task {
  request: EvaluationRequest;
  resolve: (lines: Line[][]) => void;
  reject: (error: unknown) => void;
}

export class EnginePool {
  private readonly idle: Engine[] = [];
  private readonly waiting: Task[] = [];
  private started = 0;

  constructor(
    private readonly url: string,
    private readonly size: number,
  ) {}

  evaluate(request: EvaluationRequest): Promise<Line[][]> {
    return new Promise((resolve, reject) => {
      const task = { request, resolve, reject };
      // Few positions: the player is waiting for one move, not for whole games.
      if (request.positions.length === 1) this.waiting.unshift(task);
      else this.waiting.push(task);
      this.next();
    });
  }

  private next() {
    if (!this.waiting.length) return;
    let engine = this.idle.pop();
    if (!engine) {
      if (this.started >= this.size) return;
      this.started += 1;
      engine = new Engine(this.url);
    }
    const task = this.waiting.shift();
    if (task) void this.run(engine, task);
  }

  private async run(engine: Engine, task: Task) {
    try {
      task.resolve(await engine.evaluate(task.request));
      this.idle.push(engine);
    } catch (error) {
      engine.close(); // the next task gets a new one
      this.started -= 1;
      task.reject(error);
    }
    this.next();
  }
}

/** Half the processors: the rest of the device stays usable. */
export const poolSize = (processors: number | undefined) =>
  Math.min(4, Math.max(1, Math.floor((processors ?? 2) / 2)));
