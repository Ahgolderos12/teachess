import { Chess } from "chess.js";
import { type CSSProperties, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation, useNavigate, useParams, useSearchParams } from "react-router-dom";

import { api } from "../api";
import { refreshCached } from "../cache";
import { BADGES } from "../badges";
import { clocksAt, formatClock, formatThinking, secondsSpent } from "../clock";
import { EvalBar, MoveList, WinChart } from "../components/analysis";
import { Board, PieceIcon } from "../components/Board";
import { BoardViews } from "../components/BoardViews";
import { Alert, JobProgress, Loading } from "../components/common";
import { GameDepth } from "../components/GameDepth";
import { GameHeader, GameStory } from "../components/GameHeader";
import { AccuracyDuel, BadgeCounts, CriticalChips } from "../components/gameSummary";
import { LevelTag } from "../components/LevelTag";
import { MoveBadge } from "../components/MoveBadge";
import { ExplanationText, Moves } from "../components/Moves";
import {
  bookExitText,
  colorToMove,
  formatPct,
  scrollWithin,
  lineText,
  shortExplanation,
  uciSquares,
} from "../format";
import { useAsync } from "../hooks";
import { firstView, type JudgedMove, type Shown, showMove, triedMove, type View } from "../marks";
import { material } from "../material";
import { otherColor } from "../moves";
import { useStatus } from "../status";
import { useSync, useSyncProgress } from "../sync";
import { useTeacher, useTeacherMove } from "../teacher";
import type {
  AnalysisResult,
  Color,
  Evaluation,
  GameDetail,
  GameInsights,
  GameMove,
  Job,
  MoveEvaluation,
  PositionEvaluation,
} from "../types";

const LAST_MOVE: CSSProperties = { backgroundColor: "rgba(255, 210, 0, 0.38)" };

export function GamePage() {
  const { id } = useParams();
  const gameId = Number(id);
  const game = useAsync(
    () =>
      Number.isInteger(gameId) && gameId > 0
        ? api.game(gameId)
        : Promise.reject(new Error("Identificador de partida no válido.")),
    [gameId],
  );
  useSyncProgress(() => {
    if (game.data?.analyzed_depth === null || game.data?.refining) game.reload();
  });

  if (game.error) {
    return (
      <Alert kind="error">
        {game.error} <Link to="/games">Volver a tus partidas</Link>
      </Alert>
    );
  }
  if (!game.data) return <Loading label="Cargando la partida…" />;
  // A new side starts the view afresh: board, critical moments and all.
  return <GameView key={`${game.data.id}-${game.data.user_color}`} game={game.data} reload={game.reload} />;
}

interface ExplorerState {
  fens: string[]; // fens[0] is where exploring started
  sans: string[];
  moveEval: MoveEvaluation | null;
  positionEval: PositionEvaluation | null;
  view: View | null; // null: the first view of the move just tried
  loading: boolean;
  error: string | null;
}

function GameView({ game, reload }: { game: GameDetail; reload: () => void }) {
  const { status, reload: reloadStatus } = useStatus();
  const { refresh: refreshSync } = useSync();
  const { open: openTeacher } = useTeacher();
  const moves = game.moves;
  const analyzed = game.analyzed_depth !== null;
  const [params] = useSearchParams();
  // From the start, to follow how the game got to each mistake; a link to a move opens on it.
  const [initialPly] = useState(() => linkedPly(game, params.get("ply")) ?? 0);
  const [current, setCurrent] = useState(initialPly);
  const [view, setView] = useState<View>(() =>
    firstView(moves[initialPly - 1]?.analysis?.explanation, true),
  );
  const [orientation, setOrientation] = useState<Color>(game.user_color);
  const [explorer, setExplorer] = useState<ExplorerState | null>(null);
  const [job, setJob] = useState<Job<AnalysisResult> | null>(null);
  const [jobError, setJobError] = useState<string | null>(null);
  const requestRef = useRef(0);
  const boardRef = useRef<HTMLDivElement>(null);
  const insights = useAsync<GameInsights | null>(
    () => (analyzed ? api.gameInsights(game.id) : Promise.resolve(null)),
    [game],
  );

  const move: GameMove | undefined = current > 0 ? moves[current - 1] : undefined;
  const analysis = move?.analysis ?? null;
  useTeacherMove(game.id, analysis && !explorer ? current : null);
  const shown = useMemo(() => {
    return move ? showMove(judgedMove(move), view) : null;
  }, [move, view]);
  const position = shown?.position ?? "after";

  const goTo = useCallback(
    (ply: number, critical = false) => {
      const target = Math.min(moves.length, Math.max(0, ply));
      setExplorer(null);
      setCurrent(target);
      setView(firstView(moves[target - 1]?.analysis?.explanation, critical));
    },
    [moves],
  );

  /** From above or below the board: the page moves to it as well. */
  const showOnBoard = (ply: number) => {
    goTo(ply, true);
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const board = boardRef.current;
    const fits = board && board.offsetHeight <= window.innerHeight;
    board?.scrollIntoView({ block: fits ? "nearest" : "start", behavior: still ? "auto" : "smooth" });
  };

  // Keyboard navigation, except while typing.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))) return;
      if (explorer) return;
      const next: Record<string, number> = {
        ArrowLeft: current - 1,
        ArrowRight: current + 1,
        ArrowUp: 0,
        ArrowDown: moves.length,
        Home: 0,
        End: moves.length,
      };
      const ply = next[event.key];
      if (ply === undefined) return;
      event.preventDefault();
      goTo(ply);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [current, moves.length, explorer, goTo]);

  // Keep the current move visible in the move list.
  useEffect(() => {
    scrollWithin(
      document.querySelector<HTMLElement>(".move-list"),
      document.querySelector<HTMLElement>(`.move-list [data-ply="${current}"]`),
    );
  }, [current]);

  // The bar describes the position on the board. Along an engine line its evaluation holds, so
  // a board further on keeps that of the position where the line starts.
  const evalBefore = position === "before" || (position === "line" && Boolean(analysis?.explanation?.reveals_best));
  const evaluation: Evaluation | null =
    current === 0
      ? game.start_eval
      : evalBefore
        ? (analysis?.eval_before ?? null)
        : (analysis?.eval_after ?? null);

  // --- board -----------------------------------------------------------------------

  const explorerFen = explorer ? explorer.fens[explorer.fens.length - 1]! : null;
  const tried = useMemo(() => {
    if (!explorer?.moveEval) return null;
    const judged = triedMove(explorer.fens.at(-2)!, explorer.sans.at(-1)!, explorer.moveEval);
    const against = colorToMove(judged.fenBefore) !== game.user_color;
    return showMove({ ...judged, against }, explorer.view ?? firstView(judged.explanation));
  }, [explorer, game.user_color]);
  const drawn = explorer ? tried : shown;
  const boardFen = drawn?.fen ?? explorerFen ?? move?.fen_after ?? game.start_fen;

  const squareStyles = useMemo(() => {
    const styles: Record<string, CSSProperties> = {};
    if (!explorer && position === "after") {
      for (const square of uciSquares(move?.uci) ?? []) styles[square] = LAST_MOVE;
    }
    return { ...styles, ...drawn?.squareStyles };
  }, [explorer, position, move, drawn]);

  // The verdict stays on the square the piece moved to, also when showing the best move.
  const explored = explorer?.moveEval;
  const badge = explored
    ? tried?.position === "line" ? null : { square: destination(explorer.fens, explorer.sans), badge: explored.badge }
    : !explorer && move && analysis && position !== "line"
      ? { square: uciSquares(move.uci)![1], badge: analysis.badge }
      : null;

  // --- explorer ------------------------------------------------------------------------

  const engineGameId = analyzed ? game.id : undefined;

  const startExplorer = () => {
    requestRef.current += 1;
    setExplorer({
      fens: [boardFen],
      sans: [],
      moveEval: null,
      positionEval: null,
      view: null,
      loading: false,
      error: null,
    });
  };

  const onPieceDrop = ({
    sourceSquare,
    targetSquare,
    piece,
  }: {
    sourceSquare: string;
    targetSquare: string | null;
    piece: { pieceType: string };
  }): boolean => {
    if (!explorer || !explorerFen || !targetSquare || !status?.stockfish) return false;
    const chess = new Chess(explorerFen);
    const promotes = piece.pieceType[1] === "P" && /[18]$/.test(targetSquare);
    let played;
    try {
      played = chess.move({ from: sourceSquare, to: targetSquare, promotion: promotes ? "q" : undefined });
    } catch {
      return false; // illegal: the piece goes back
    }
    const request = ++requestRef.current;
    setExplorer({
      ...explorer,
      fens: [...explorer.fens, chess.fen()],
      sans: [...explorer.sans, played.san],
      moveEval: null,
      positionEval: null,
      view: null,
      loading: true,
      error: null,
    });
    api
      .evaluateMove(explorerFen, played.lan, engineGameId)
      .then((result) => {
        if (requestRef.current === request) {
          setExplorer((s) => (s ? { ...s, moveEval: result, loading: false } : s));
        }
      })
      .catch((err: unknown) => {
        if (requestRef.current === request) {
          setExplorer((s) => (s ? { ...s, loading: false, error: messageOf(err) } : s));
        }
      });
    return true;
  };

  const undoExplorer = () => {
    if (!explorer || explorer.sans.length === 0) return;
    requestRef.current += 1;
    setExplorer({
      ...explorer,
      fens: explorer.fens.slice(0, -1),
      sans: explorer.sans.slice(0, -1),
      moveEval: null,
      positionEval: null,
      view: null,
      loading: false,
      error: null,
    });
  };

  const evaluateExplorerPosition = () => {
    if (!explorer || !explorerFen) return;
    const request = ++requestRef.current;
    setExplorer({ ...explorer, loading: true, error: null, positionEval: null });
    api
      .evaluate(explorerFen, engineGameId)
      .then((result) => {
        if (requestRef.current === request) {
          setExplorer((s) => (s ? { ...s, positionEval: result, loading: false } : s));
        }
      })
      .catch((err: unknown) => {
        if (requestRef.current === request) {
          setExplorer((s) => (s ? { ...s, loading: false, error: messageOf(err) } : s));
        }
      });
  };

  const sideToMove = (explorerFen ?? boardFen).split(" ")[1] === "b" ? "b" : "w";

  // --- analysis job ----------------------------------------------------------------------

  const analyse = async () => {
    setJobError(null);
    try {
      setJob(await api.startAnalysis({ game_id: game.id }));
    } catch (err) {
      setJobError(messageOf(err));
    }
  };

  const critical = moves.filter((m) => m.by_user && m.analysis && m.analysis.classification !== "ok");
  const clocks = clocksAt(moves, current, game.time_control);
  const nextCritical = critical.find((m) => m.ply > current) ?? critical[0];

  return (
    <div className="game-page">
      <GameHeader game={game} insights={insights.data}>
        {game.platform === "pgn" && <ImportedGameActions game={game} reload={reload} />}
      </GameHeader>
      <GameStory game={game} onSelect={showOnBoard} />

      {!analyzed && (
        <div className="analyse-banner">
          {job ? (
            <JobProgress
              job={job}
              onFinish={(finished) => {
                if (finished.status === "done") {
                  reload();
                  reloadStatus();
                  refreshSync();
                }
              }}
            />
          ) : (
            <Alert kind="info">
              Esta partida no está analizada.{" "}
              {status?.stockfish ? (
                <button type="button" className="button button-small" onClick={analyse}>
                  Analizar con Stockfish
                </button>
              ) : (
                "Configura Stockfish para analizarla."
              )}
            </Alert>
          )}
          {jobError && <Alert kind="error">{jobError}</Alert>}
        </div>
      )}

      <div className="game-layout">
        <div className="board-column" ref={boardRef}>
          <PlayerBar game={game} color={orientation === "white" ? "black" : "white"} fen={boardFen} clocks={clocks} />
          <div className="board-wrap">
            <EvalBar evaluation={explorer ? null : evaluation} orientation={orientation} />
            <div className="board">
              <Board
                badge={badge}
                options={{
                  id: "teachess-board",
                  position: boardFen,
                  boardOrientation: orientation,
                  arrows: drawn?.arrows ?? [],
                  squareStyles,
                  // A board further along the line is only there to look at.
                  allowDragging: Boolean(explorer && status?.stockfish && (tried?.position ?? "after") === "after"),
                  canDragPiece: ({ piece }) => piece.pieceType[0] === sideToMove,
                  onPieceDrop,
                  animationDurationInMs: 180,
                }}
              />
            </div>
          </div>
          <PlayerBar game={game} color={orientation} fen={boardFen} clocks={clocks} />

          {!explorer ? (
            <div className="board-controls">
              <button type="button" className="icon-button" onClick={() => goTo(0)} disabled={current === 0} aria-label="Inicio">
                ⏮
              </button>
              <button type="button" className="icon-button" onClick={() => goTo(current - 1)} disabled={current === 0} aria-label="Jugada anterior">
                ◀
              </button>
              <span className="ply-indicator">
                {current}/{moves.length}
              </span>
              <button type="button" className="icon-button" onClick={() => goTo(current + 1)} disabled={current === moves.length} aria-label="Jugada siguiente">
                ▶
              </button>
              <button type="button" className="icon-button" onClick={() => goTo(moves.length)} disabled={current === moves.length} aria-label="Final">
                ⏭
              </button>
              <button
                type="button"
                className="icon-button"
                onClick={() => setOrientation((o) => (o === "white" ? "black" : "white"))}
                aria-label="Girar el tablero"
                title="Girar el tablero"
              >
                ⇅
              </button>
              {analyzed && <BoardViews shown={shown} onChange={setView} />}
              {status?.stockfish && (
                <button type="button" className="button button-small button-secondary" onClick={startExplorer}>
                  Explorar
                </button>
              )}
            </div>
          ) : (
            <ExplorerPanel
              explorer={explorer}
              shown={tried}
              onView={(next) => setExplorer({ ...explorer, view: next })}
              onUndo={undoExplorer}
              onEvaluate={evaluateExplorerPosition}
              onExit={() => setExplorer(null)}
            />
          )}

        </div>

        {analyzed && (
          <>
            <section className="game-chart">
              <h2>Cómo cambió la partida</h2>
              <WinChart
                start={game.start_eval}
                moves={moves}
                user={game.user_color}
                current={current}
                onSelect={goTo}
              />
              <h3>Tus momentos críticos</h3>
              <CriticalChips moves={critical} current={current} onSelect={(ply) => goTo(ply, true)} />
            </section>
            <AccuracyDuel game={game} />
            <BadgeCounts
              moves={moves}
              user={game.user_color}
              current={current}
              onSelect={(ply) => goTo(ply, true)}
            />
          </>
        )}

        <div className="side-column">
          {!explorer && <MoveStrip move={move} game={game} shown={shown} />}
          <section className="moves-section">
            <h2>Jugadas</h2>
            <MoveList moves={moves} book={game.book} current={current} onSelect={(ply) => goTo(ply)} />
          </section>
          {!explorer && analyzed && (
            <div className="exercise-actions">
              {nextCritical && nextCritical.ply !== current && (
                <button type="button" className="button" onClick={() => goTo(nextCritical.ply, true)}>
                  Siguiente momento
                </button>
              )}
              <button type="button" className="button button-secondary" onClick={openTeacher}>
                Preguntar al Teacher
              </button>
            </div>
          )}
        </div>
      </div>

      {analyzed && <GameDepth game={game} insights={insights} onSelect={showOnBoard} />}
    </div>
  );
}

/** Move given in the address (`?ply=33`), e.g. from the exercise of the day. */
function linkedPly(game: GameDetail, text: string | null): number | null {
  const ply = Number(text);
  return Number.isInteger(ply) && ply > 0 && ply <= game.moves.length ? ply : null;
}

/** Without analysis there is no verdict, but what the move creates can still be drawn. */
function judgedMove(move: GameMove): JudgedMove {
  const { analysis } = move;
  return {
    fenBefore: move.fen_before,
    fenAfter: move.fen_after,
    uci: move.uci,
    bestUci: analysis?.best_move_uci ?? null,
    failed: analysis !== null && analysis.classification !== "ok",
    explanation: analysis?.explanation ?? null,
    created: move.created,
    against: !move.by_user,
  };
}

/** Square the last explored move went to. */
function destination(fens: string[], sans: string[]): string {
  const chess = new Chess(fens[fens.length - 2]);
  return chess.move(sans[sans.length - 1]!).to;
}

function messageOf(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** Fix or delete a game imported by hand; the rest come back with the next sync. */
function ImportedGameActions({ game, reload }: { game: GameDetail; reload: () => void }) {
  const { state } = useLocation() as { state: { list?: string } | null };
  const { reload: reloadStatus } = useStatus();
  const navigate = useNavigate();
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const other: Color = game.user_color === "white" ? "black" : "white";

  const run = (action: Promise<unknown>, done: () => void) => {
    setBusy(true);
    setError(null);
    action
      .then(() => {
        reloadStatus();
        done();
      })
      .catch((err: unknown) => setError(messageOf(err)))
      .finally(() => setBusy(false));
  };

  return (
    <div className="imported-actions">
      <span className="muted">Importada a mano.</span>
      {confirming ? (
        <>
          <span>¿Eliminar la partida y su análisis?</span>
          <button
            type="button"
            className="link-button error-text"
            disabled={busy}
            onClick={() =>
              run(api.deleteGame(game.id), () => {
                refreshCached("games:");
                navigate(`/games${state?.list ?? ""}`, { replace: true });
              })
            }
          >
            Sí, eliminar
          </button>
          <button type="button" className="link-button" disabled={busy} onClick={() => setConfirming(false)}>
            Cancelar
          </button>
        </>
      ) : (
        <>
          <button
            type="button"
            className="link-button"
            disabled={busy}
            onClick={() => run(api.setPlayer(game.id, other), reload)}
          >
            Yo era {game.opponent} ({other === "white" ? "blancas" : "negras"})
          </button>
          <button type="button" className="link-button" disabled={busy} onClick={() => setConfirming(true)}>
            Eliminar partida
          </button>
        </>
      )}
      {error && <Alert kind="error">{error}</Alert>}
    </div>
  );
}

/** A player next to the board: rating, material and clock in the position shown. */
function PlayerBar({
  game,
  color,
  fen,
  clocks,
}: {
  game: GameDetail;
  color: Color;
  fen: string;
  clocks: Record<Color, number | null> | null;
}) {
  const isUser = color === game.user_color;
  const elo = isUser ? game.user_elo : game.opponent_elo;
  const clock = clocks?.[color] ?? null;
  const { points, captured } = material(fen);
  const rival: Color = color === "white" ? "black" : "white";
  const ahead = points[color] - points[rival];
  return (
    <div className="player-bar">
      <span className="player-name">
        <strong>{color === "white" ? game.white : game.black}</strong>
        {elo !== null && <span className="muted"> {elo}</span>}
      </span>
      <span className="player-material" title="Piezas capturadas y ventaja de material">
        <span className="player-captured" aria-hidden="true">
          {captured[color].map((piece, i) => (
            <PieceIcon key={i} code={`${rival[0]}${piece.toUpperCase()}`} />
          ))}
        </span>
        {ahead > 0 && <strong>+{ahead}</strong>}
      </span>
      {clock !== null && (
        <span className={colorToMove(fen) === color ? "clock clock-running" : "clock"} title="Tiempo restante">
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <path d="M8 2.2a5.8 5.8 0 1 0 .01 0zM8 4.8V8l2.2 1.5" />
          </svg>
          {formatClock(clock)}
        </span>
      )}
    </div>
  );
}

/** The current move in a few lines of fixed height, so the move list below hardly moves. */
function MoveStrip({
  move,
  game,
  shown,
}: {
  move: GameMove | undefined;
  game: GameDetail;
  shown: Shown | null; // what the board draws, to put it into words
}) {
  if (!move) {
    return (
      <section className="move-strip">
        <div className="move-strip-head">
          <h2>Posición inicial</h2>
        </div>
        <p className="muted">← y → pasan jugada; ↑ y ↓ van al inicio y al final.</p>
      </section>
    );
  }
  const a = move.analysis;
  const own = (whitePct: number) => Math.round(game.user_color === "white" ? whitePct : 100 - whitePct);
  const spent = secondsSpent(game.moves, move.ply, game.time_control);
  const failed = a !== null && a.classification !== "ok" && move.by_user;
  const path = shown?.path;
  const created = shown?.view === "game" ? move.created?.text : undefined;
  return (
    <section className="move-strip">
      <div className="move-strip-head">
        {a && <MoveBadge badge={a.badge} size={32} />}
        <div>
          <h2>
            <Moves text={`${move.label}${move.san}`} />
          </h2>
          <span className="muted">
            {a ? BADGES[a.badge].label : "Sin análisis del motor"}
            {spent !== null && ` en ${formatThinking(spent)}`}
          </span>{" "}
          <LevelTag level={a?.level} />
        </div>
        {a && (
          <div className="move-strip-win">
            <span>
              {own(a.eval_before.white_win_pct)} →{" "}
              <strong className={failed ? "move-bad" : ""}>{own(a.eval_after.white_win_pct)} %</strong>
            </span>
            <span className="muted">Tu prob. de ganar</span>
          </div>
        )}
      </div>
      <p title={a?.explanation?.text}>
        {a?.explanation ? (
          <ExplanationText
            explanation={a.explanation}
            mover={move.color}
            text={shortExplanation(a.explanation.text)}
          />
        ) : created ? (
          created
        ) : (
          game.book?.exit_ply === move.ply && (
            <Moves text={bookExitText(game.book)} color={move.color} />
          )
        )}
      </p>
      {a?.explanation && created && <p>{created}</p>}
      {path && <p className="muted">En el tablero, tras <Moves text={path} /></p>}
    </section>
  );
}

function ExplorerPanel({
  explorer,
  shown,
  onView,
  onUndo,
  onEvaluate,
  onExit,
}: {
  explorer: ExplorerState;
  shown: Shown | null;
  onView: (view: View) => void;
  onUndo: () => void;
  onEvaluate: () => void;
  onExit: () => void;
}) {
  const m = explorer.moveEval;
  const p = explorer.positionEval;
  // Of the position on the board; the move just judged was the other side's.
  const turn = colorToMove(explorer.fens[explorer.fens.length - 1]!);
  const mover = otherColor(turn);
  return (
    <section className="card explorer">
      <div className="explorer-header">
        <h2>Explorador</h2>
        <div className="toolbar">
          <button type="button" className="button button-small button-secondary" onClick={onUndo} disabled={explorer.sans.length === 0}>
            Deshacer
          </button>
          <button type="button" className="button button-small button-secondary" onClick={onEvaluate} disabled={explorer.loading}>
            Evaluar posición
          </button>
          <button type="button" className="button button-small" onClick={onExit}>
            Volver a la partida
          </button>
        </div>
      </div>
      <p className="muted small">
        Mueve las piezas para probar ideas; Stockfish evalúa cada jugada. Los peones coronan en
        dama.
      </p>
      {explorer.sans.length > 0 && (
        <p className="mono">
          <Moves text={lineText(explorer.fens[0]!, explorer.sans)} />
        </p>
      )}
      {explorer.loading && <p className="muted">Stockfish está pensando…</p>}
      {explorer.error && <Alert kind="error">{explorer.error}</Alert>}
      {m && (
        <p>
          <MoveBadge badge={m.badge} size={22} /> <strong><Moves text={m.move} color={mover} /></strong>{" "}
          {m.is_best ? (
            "es la mejor jugada."
          ) : (
            <>
              Mejor era <strong><Moves text={m.best_move ?? "—"} color={mover} /></strong>
              {m.win_loss_pct > 0 && <> (pierdes {formatPct(m.win_loss_pct)})</>}.
            </>
          )}{" "}
          {m.explanation && (
            <>
              <ExplanationText explanation={m.explanation} mover={mover} />{" "}
            </>
          )}
          Evaluación: {m.eval_before} → <strong>{m.eval_after}</strong>
          {m.best_reply_line && (
            <>
              <br />
              <span className="muted small">Respuesta del motor: </span>
              <span className="mono"><Moves text={m.best_reply_line} /></span>
            </>
          )}
        </p>
      )}
      {shown && (shown.canWhy || shown.canBest) && (
        <div className="board-views">
          <BoardViews shown={shown} onChange={onView} />
          {shown.path && <span className="muted">En el tablero, tras <Moves text={shown.path} /></span>}
        </div>
      )}
      {p && (
        <p>
          {p.game_over ? (
            <>Partida terminada: {p.result}</>
          ) : (
            <>
              Evaluación <strong>{p.eval}</strong>
              {p.white_win_pct !== undefined && <> · blancas {formatPct(p.white_win_pct)}</>}
              {p.best_move && (
                <>
                  {" "}
                  · mejor <strong><Moves text={p.best_move} color={turn} /></strong>
                </>
              )}
              {p.engine_line && (
                <>
                  <br />
                  <span className="mono"><Moves text={p.engine_line} /></span>
                </>
              )}
            </>
          )}
        </p>
      )}
    </section>
  );
}
