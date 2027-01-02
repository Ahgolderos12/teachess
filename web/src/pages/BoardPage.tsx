import { type CSSProperties, useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";

import { BADGES } from "../badges";
import { EvalBar, LAST_MOVE, MoveList } from "../components/analysis";
import { Board, PieceIcon } from "../components/Board";
import { BoardViews } from "../components/BoardViews";
import { Alert } from "../components/common";
import { MoveBadge } from "../components/MoveBadge";
import { ExplanationText, Moves } from "../components/Moves";
import { PositionEditor } from "../components/PositionEditor";
import { formatPct, lineSteps, scrollWithin, uciSquares } from "../format";
import { emptyLine, ending, engineMoves, fenAt, promotes, readLine, START_FEN, stepOf, toPgn, wholeLine } from "../freeBoard";
import { firstView, judgedMove, showMove, type View, withBestArrow } from "../marks";
import { material } from "../material";
import { setPref, usePref } from "../prefs";
import { useStatus } from "../status";
import type { Color, Evaluation } from "../types";
import { useFreeBoard } from "../useFreeBoard";
import { type Cursor, currentMove, inGame, step } from "../variations";

/** A board of one's own: try moves with Stockfish from any position, or set one up. */
export function BoardPage() {
  const [params, setParams] = useSearchParams();
  const { status } = useStatus();
  const engine = Boolean(status?.stockfish);
  const side = params.get("side") === "black" ? "black" : "white";
  const board = useFreeBoard(params.get("fen"), side, engine);
  const editing = params.has("edit");
  const arrived = params.has("fen");
  // Already on the board: reloading the page must not undo what is played on it.
  useEffect(() => {
    if (arrived) setParams({}, { replace: true });
  }, [arrived, setParams]);
  const fen = fenAt(board.line, board.cursor);
  const edit = (on: boolean) => setParams(on ? { edit: "1" } : {});

  return (
    <div className="game-page free-board">
      <header className="free-board-head">
        <h1>Tablero</h1>
        <div className="tabs" role="group" aria-label="Qué hacer en el tablero">
          <button type="button" className={`tab ${editing ? "" : "tab-active"}`} aria-pressed={!editing} onClick={() => edit(false)}>
            Analizar
          </button>
          <button type="button" className={`tab ${editing ? "tab-active" : ""}`} aria-pressed={editing} onClick={() => edit(true)}>
            Editar posición
          </button>
        </div>
      </header>
      {editing ? (
        <PositionEditor
          fen={fen}
          orientation={board.orientation}
          onFlip={board.flip}
          onCancel={() => edit(false)}
          onDone={(next) => {
            // Untouched, the moves that led to it stay.
            if (!samePosition(next, fen)) board.load(emptyLine(next));
            edit(false);
          }}
        />
      ) : (
        <Analysis board={board} engine={engine} ready={status !== null} />
      )}
    </div>
  );
}

const samePosition = (a: string, b: string) => a.split(" ").slice(0, 4).join() === b.split(" ").slice(0, 4).join();

function Analysis({ board, engine, ready }: { board: ReturnType<typeof useFreeBoard>; engine: boolean; ready: boolean }) {
  const { line, cursor, move, orientation, start } = board;
  const { moves, variations } = line;
  const [asked, setAsked] = useState<View | null>(null); // null: the first view of each move
  const [reasonStep, setReasonStep] = useState<number | null>(null);
  const [promoting, setPromoting] = useState<{ from: string; to: string; color: Color; parent: Cursor } | null>(null);
  const nextArrow = usePref("nextArrow");
  const tactics = usePref("tactics");

  const fen = fenAt(line, cursor);
  const over = ending(fen);
  const reply = over ? [] : engineMoves(fen, move ? move.analysis?.engine_line : start.reply);
  const judged = move && judgedMove(move);
  const drawn = judged
    ? showMove(tactics ? judged : { ...judged, created: null }, asked ?? firstView(judged.explanation), reasonStep)
    : null;
  const nextUci = nextArrow ? (reply[0]?.uci ?? null) : null;
  const plain = { view: "game", fen, position: "after", line: null, canWhy: false, canBest: false, arrows: [], squareStyles: {}, icons: [] } as const;
  const shown = withBestArrow(drawn ?? { ...plain, arrows: [], icons: [] }, asked === "why" ? null : nextUci);
  const position = shown.position;

  const setView = (next: View | null) => {
    setAsked(next);
    setReasonStep(null);
  };
  const show = (target: Cursor) => {
    board.goTo(target);
    setView(null);
    setPromoting(null);
  };
  const back = step(moves, variations, cursor, -1);
  const forward = step(moves, variations, cursor, 1);
  const atEnd = forward.ply === cursor.ply && forward.at === cursor.at;
  const variation = variations.find((v) => v.id === cursor.variation);
  const lineEnd = variation ? { ...cursor, at: variation.moves.length } : inGame(moves.length);

  const play = (parent: Cursor, from: string, to: string, promotion?: string): boolean => {
    setPromoting(null);
    if (!board.playFrom(parent, [{ from, to, promotion }])) return false;
    setView(null);
    return true;
  };
  /** In "Mejor", instead of the move; else after it. */
  const onMove = (from: string, to: string): boolean => {
    const parent = position === "before" ? back : cursor;
    const color = promotes(shown.fen, from, to);
    if (!color) return play(parent, from, to);
    setPromoting({ from, to, color, parent });
    return false; // the pawn waits where it is
  };

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))) return;
      if (event.ctrlKey || event.altKey || event.metaKey) return;
      const reason = reasonStep !== null ? shown.line : null;
      const keys: Record<string, () => void> = {
        ArrowLeft: () => (reason ? setReasonStep(reason.at > 0 ? reason.at - 1 : null) : show(back)),
        ArrowRight: () => (reason ? setReasonStep(Math.min(reason.sans.length, reason.at + 1)) : show(forward)),
        ArrowUp: () => show(inGame(0)),
        ArrowDown: () => show(lineEnd),
        Home: () => show(inGame(0)),
        End: () => show(lineEnd),
      };
      const action = keys[event.key];
      if (!action) return;
      event.preventDefault();
      action();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  useEffect(() => {
    const list = document.querySelector<HTMLElement>(".move-list");
    scrollWithin(list, list?.querySelector<HTMLElement>("[aria-current]") ?? null);
  }, [cursor, moves.length]);

  const before = position === "before" || (position === "line" && Boolean(move?.analysis?.explanation?.reveals_best));
  const now = move ? (move.analysis?.eval_after ?? null) : start.evaluation;
  const previous = currentMove(moves, variations, back);
  // While Stockfish looks at a new move, the bar keeps the last position it knows.
  const last = back.ply === 0 && back.variation === null ? start.evaluation : (previous?.analysis?.eval_after ?? null);
  const evaluation = before ? (move?.analysis?.eval_before ?? null) : (now ?? (move?.pending ? last : null));
  const thinking = move ? move.pending : start.waiting ? (start.evaluation ? "refining" : "first") : undefined;

  const squareStyles: Record<string, CSSProperties> = {};
  if (position === "after") for (const square of uciSquares(move?.uci) ?? []) squareStyles[square] = LAST_MOVE;
  const badge =
    engine && move && position !== "line" && (move.analysis || move.pending)
      ? { square: uciSquares(move.uci)![1], badge: move.analysis?.badge ?? null }
      : null;

  return (
    <div className="game-layout">
      <div className="board-column">
        <div className="board-wrap">
          <EvalBar evaluation={evaluation} orientation={orientation} waiting={thinking === "first"} />
          <div className="board">
            <Board
              badge={badge}
              icons={shown.icons}
              options={{
                id: "teachess-board",
                position: shown.fen,
                boardOrientation: orientation,
                arrows: shown.arrows,
                squareStyles: { ...squareStyles, ...shown.squareStyles },
                animationDurationInMs: 180,
              }}
              onMove={position === "line" ? undefined : onMove}
            />
            {promoting && (
              <div className="promotion" role="dialog" aria-label="Elige en qué se convierte el peón">
                {(["Q", "R", "B", "N"] as const).map((type) => (
                  <button
                    key={type}
                    type="button"
                    autoFocus={type === "Q"}
                    aria-label={{ Q: "Dama", R: "Torre", B: "Alfil", N: "Caballo" }[type]}
                    onClick={() => play(promoting.parent, promoting.from, promoting.to, type.toLowerCase())}
                  >
                    <PieceIcon code={`${promoting.color[0]}${type}`} />
                  </button>
                ))}
                <button type="button" className="link-button" onClick={() => setPromoting(null)}>
                  Cancelar
                </button>
              </div>
            )}
          </div>
        </div>
        <div className="board-controls">
          <button type="button" className="icon-button" onClick={() => show(inGame(0))} disabled={!move} aria-label="Inicio">
            ⏮
          </button>
          <button type="button" className="icon-button" onClick={() => show(back)} disabled={!move} aria-label="Jugada anterior">
            ◀
          </button>
          <span className="ply-indicator">
            {variation ? `Variante ${cursor.at}/${variation.moves.length}` : `${cursor.ply}/${moves.length}`}
          </span>
          <button type="button" className="icon-button" onClick={() => show(forward)} disabled={atEnd} aria-label="Jugada siguiente">
            ▶
          </button>
          <button type="button" className="icon-button" onClick={() => show(lineEnd)} disabled={atEnd} aria-label="Final">
            ⏭
          </button>
          <button type="button" className="icon-button" onClick={board.flip} aria-label="Girar el tablero" title="Girar el tablero">
            ⇅
          </button>
          <button
            type="button"
            className="icon-button"
            aria-pressed={nextArrow}
            aria-label="Señalar la mejor jugada siguiente"
            title="Señala con una flecha la mejor jugada desde esta posición"
            onClick={() => setPref("nextArrow", !nextArrow)}
          >
            <svg className="arrow-icon" viewBox="0 0 16 16" aria-hidden="true">
              <path d="M3 13 12 4M6 4h6v6" />
            </svg>
          </button>
          <BoardViews
            shown={drawn}
            onChange={(next) => setView(next === "game" && drawn?.view === "why" && !asked ? "why" : next)}
            onStep={setReasonStep}
          />
        </div>
        {asked === "why" && drawn?.view === "why" && move?.analysis?.explanation && (
          <p className="why-text">
            <ExplanationText explanation={move.analysis.explanation} mover={move.color} />
          </p>
        )}
      </div>

      <section className="game-now engine-box" aria-label="Lo que dice Stockfish">
        {move ? (
          <div className="move-strip-head">
            {move.analysis && <MoveBadge badge={move.analysis.badge} size={32} />}
            <div>
              <h2>
                <Moves text={`${move.label}${move.san}`} />
              </h2>
              <span className="muted">
                {move.analysis ? BADGES[move.analysis.badge].label : move.pending && engine ? "Stockfish está pensando…" : "Sin valorar"}
              </span>
            </div>
          </div>
        ) : (
          <div className="move-strip-head">
            <h2>{line.start === START_FEN ? "Posición inicial" : "Tu posición"}</h2>
          </div>
        )}
        {ready && !engine ? null : (
          <Verdict evaluation={now} over={over} thinking={thinking} fen={fen} />
        )}
        <div className="engine-line">
          {reply.length > 0 && (
            <>
              <span className="muted">Seguiría</span>
              {lineSteps(fen, reply.map((m) => m.san)).map((text, i) => (
                <button
                  key={i}
                  type="button"
                  className="line-move"
                  title="Jugar hasta aquí"
                  onClick={() => {
                    board.playFrom(cursor, reply.slice(0, i + 1).map((m) => stepOf(m.uci)));
                    setView(null);
                  }}
                >
                  <Moves text={text.label} color={text.color} />
                </button>
              ))}
            </>
          )}
        </div>
        {board.error && <Alert kind="error">{board.error}</Alert>}
      </section>

      <div className="side-column">
        <section className="moves-section">
          <header className="free-moves-head">
            <h2>Jugadas</h2>
            {move && (
              <button
                type="button"
                className="link-button"
                title="Quita esta jugada y las que vienen después"
                onClick={() => {
                  board.cut();
                  setView(null);
                }}
              >
                Quitar jugada
              </button>
            )}
          </header>
          {moves.length > 0 ? (
            <MoveList moves={moves} book={null} variations={variations} cursor={cursor} onSelect={show} onRemove={board.remove} />
          ) : (
            <p className="muted">Mueve una pieza para empezar.</p>
          )}
        </section>
      </div>

      <Exchange
        fen={fen}
        pgn={() => toPgn(line, cursor)}
        hasMoves={wholeLine(line, cursor).length > 0}
        pristine={line.start === START_FEN && moves.length === 0}
        onText={(text) => {
          const next = readLine(text, true);
          if (next) {
            board.load(next);
            setView(null);
          }
          return next !== null;
        }}
        onReset={() => {
          board.load(emptyLine(START_FEN));
          setView(null);
        }}
      />
    </div>
  );
}

/** How the position stands: the figure, the chances of each side and the material. */
function Verdict({
  evaluation,
  over,
  thinking,
  fen,
}: {
  evaluation: Evaluation | null;
  over: string | null;
  thinking: "first" | "refining" | undefined;
  fen: string;
}) {
  const { points } = material(fen);
  const lead = points.white - points.black;
  const balance = lead === 0 ? "Material igualado" : `${lead > 0 ? "Blancas" : "Negras"} +${Math.abs(lead)} de material`;
  if (over) return <p className="engine-eval">{over}</p>;
  return (
    <div>
      <p className="engine-eval">
        {evaluation?.text ?? "…"}
        {evaluation && (
          <span>
            Blancas {formatPct(evaluation.white_win_pct)} · Negras {formatPct(100 - evaluation.white_win_pct)}
          </span>
        )}
      </p>
      <p className="muted small">
        {balance}
        {evaluation && ` · Profundidad ${evaluation.depth}`}
        {thinking === "refining" && " · afinando…"}
      </p>
    </div>
  );
}

/** Brings a position or a game in, and takes them out. */
function Exchange({
  fen,
  pgn,
  hasMoves,
  pristine,
  onText,
  onReset,
}: {
  fen: string;
  pgn: () => string;
  hasMoves: boolean;
  pristine: boolean;
  onText: (text: string) => boolean;
  onReset: () => void;
}) {
  const [text, setText] = useState("");
  const [failed, setFailed] = useState(false);
  const send = (given: string) => {
    const read = onText(given);
    setFailed(!read);
    setText(read ? "" : given);
  };
  return (
    <section className="game-verdicts exchange">
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (text.trim()) send(text);
        }}
      >
        <label className="field">
          Poner una posición o una partida
          <textarea
            rows={2}
            value={text}
            spellCheck={false}
            placeholder="Pega un FEN o un PGN"
            onChange={(e) => {
              setText(e.target.value);
              setFailed(false);
            }}
            onPaste={(e) => {
              if (text.trim()) return;
              e.preventDefault();
              e.currentTarget.blur(); // the arrow keys go back to the board
              send(e.clipboardData.getData("text"));
            }}
          />
        </label>
        {failed && <p className="error-text" role="alert">Ese texto no es un FEN ni un PGN que se pueda jugar.</p>}
        {text.trim() && (
          <button type="submit" className="button button-small">
            Ponerla en el tablero
          </button>
        )}
      </form>
      <div className="toolbar">
        <CopyButton label="Copiar FEN" text={() => fen} />
        {hasMoves && <CopyButton label="Copiar PGN" text={pgn} />}
        {!pristine && (
          <button type="button" className="button button-small button-secondary" onClick={onReset}>
            Empezar de cero
          </button>
        )}
      </div>
    </section>
  );
}

function CopyButton({ label, text }: { label: string; text: () => string }) {
  const [state, setState] = useState<"copied" | "failed" | null>(null);
  useEffect(() => {
    if (!state) return;
    const timer = window.setTimeout(() => setState(null), 2000);
    return () => window.clearTimeout(timer);
  }, [state]);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text());
      setState("copied");
    } catch {
      setState("failed");
    }
  };
  return (
    <button type="button" className="button button-small button-secondary" onClick={() => void copy()} aria-live="polite">
      {state === "copied" ? "Copiado" : state === "failed" ? "No se pudo copiar" : label}
    </button>
  );
}
