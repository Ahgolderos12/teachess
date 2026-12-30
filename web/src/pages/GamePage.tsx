import { Chess } from "chess.js";
import { type CSSProperties, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation, useNavigate, useParams, useSearchParams } from "react-router-dom";

import { api } from "../api";
import { BADGES } from "../badges";
import { BadgeSummary, EvalBar, MoveList, WinChart } from "../components/analysis";
import { Board, PieceIcon } from "../components/Board";
import { BoardViews } from "../components/BoardViews";
import { Alert, JobProgress, Loading } from "../components/common";
import { LevelTag } from "../components/LevelTag";
import { MoveBadge } from "../components/MoveBadge";
import { ExplanationText, Moves } from "../components/Moves";
import {
  bookExitText,
  colorToMove,
  formatAcpl,
  formatDay,
  formatNumber,
  formatPct,
  formatTimeControl,
  openingName,
  PLATFORM_LABELS,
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
  const [initialPly] = useState(() => linkedPly(game, params.get("ply")) ?? firstCriticalPly(game));
  const [current, setCurrent] = useState(initialPly ?? 0);
  const [view, setView] = useState<View>(() =>
    firstView(moves[(initialPly ?? 0) - 1]?.analysis?.explanation, true),
  );
  const [orientation, setOrientation] = useState<Color>(game.user_color);
  const [explorer, setExplorer] = useState<ExplorerState | null>(null);
  const [job, setJob] = useState<Job<AnalysisResult> | null>(null);
  const [jobError, setJobError] = useState<string | null>(null);
  const requestRef = useRef(0);

  const move: GameMove | undefined = current > 0 ? moves[current - 1] : undefined;
  const analysis = move?.analysis ?? null;
  useTeacherMove(game.id, analysis && !explorer ? current : null);
  const shown = useMemo(() => {
    const judged = move && judgedMove(move);
    return judged ? showMove(judged, view) : null;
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
    return showMove(judged, explorer.view ?? firstView(judged.explanation));
  }, [explorer]);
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
  const nextCritical = critical.find((m) => m.ply > current) ?? critical[0];

  return (
    <div className="game-page">
      <GameHeader game={game} reload={reload} onSelect={(ply) => goTo(ply, true)} />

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
        <div className="board-column">
          <PlayerBar game={game} color={orientation === "white" ? "black" : "white"} fen={boardFen} />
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
                  allowDrawingArrows: true,
                  canDragPiece: ({ piece }) => piece.pieceType[0] === sideToMove,
                  onPieceDrop,
                  animationDurationInMs: 180,
                }}
              />
            </div>
          </div>
          <PlayerBar game={game} color={orientation} fen={boardFen} />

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

        <div className="side-column">
          {!explorer && <MoveStrip move={move} game={game} path={shown?.path ?? ""} />}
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

      {analyzed && (
        <>
          <section className="ruled ruled-strong">
            <h2>Cómo cambió la partida</h2>
            <WinChart
              start={game.start_eval}
              moves={moves}
              user={game.user_color}
              current={current}
              onSelect={goTo}
            />
          </section>
          <div className="columns-2">
            <section className="ruled">
              <h2>Tus momentos críticos</h2>
              {critical.length === 0 ? (
                <p className="muted">Sin imprecisiones ni errores según el motor.</p>
              ) : (
                <CriticalMoments moves={critical} current={current} onSelect={(ply) => goTo(ply, true)} />
              )}
            </section>
            <section className="ruled">
              <h2>Insignias de la partida</h2>
              <BadgeSummary moves={moves} user={game.user_color} />
              <p className="muted small">
                Pérdida media por jugada: {formatAcpl(game.summary?.acpl)} centésimas de peón (ACPL).
              </p>
            </section>
          </div>
        </>
      )}
    </div>
  );
}

function CriticalMoments({
  moves,
  current,
  onSelect,
}: {
  moves: GameMove[];
  current: number;
  onSelect: (ply: number) => void;
}) {
  return (
    <ul className="critical-list">
      {moves.map((m) => (
        <li key={m.ply}>
          <button
            type="button"
            className={`critical ${m.ply === current ? "critical-current" : ""}`}
            onClick={() => {
              onSelect(m.ply);
              window.scrollTo({ top: 0, behavior: "smooth" });
            }}
          >
            <MoveBadge badge={m.analysis!.badge} size={22} />
            <span>
              <strong>
                <Moves text={`${m.label}${m.san}`} />
              </strong>{" "}
              <span className="muted small">−{formatPct(m.analysis!.win_loss)}</span>{" "}
              <LevelTag level={m.analysis!.level} />
              <span className="critical-why">
                {m.analysis!.explanation && (
                  <ExplanationText explanation={m.analysis!.explanation} mover={m.color} />
                )}
              </span>
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}

/** Move given in the address (`?ply=33`), e.g. from the exercise of the day. */
function linkedPly(game: GameDetail, text: string | null): number | null {
  const ply = Number(text);
  return Number.isInteger(ply) && ply > 0 && ply <= game.moves.length ? ply : null;
}

function firstCriticalPly(game: GameDetail): number | null {
  const worst = game.moves
    .filter((m) => m.by_user && m.analysis && m.analysis.classification !== "ok")
    .sort((a, b) => b.analysis!.win_loss - a.analysis!.win_loss)[0];
  return worst ? worst.ply : null;
}

function judgedMove(move: GameMove): JudgedMove | null {
  const { analysis } = move;
  return (
    analysis && {
      fenBefore: move.fen_before,
      fenAfter: move.fen_after,
      uci: move.uci,
      bestUci: analysis.best_move_uci,
      failed: analysis.classification !== "ok",
      explanation: analysis.explanation,
    }
  );
}

/** Square the last explored move went to. */
function destination(fens: string[], sans: string[]): string {
  const chess = new Chess(fens[fens.length - 2]);
  return chess.move(sans[sans.length - 1]!).to;
}

function messageOf(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

const HEADLINES: Record<GameDetail["user_result"], string> = {
  win: "Victoria contra",
  loss: "Derrota contra",
  draw: "Tablas con",
  unknown: "Partida contra",
};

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
              run(api.deleteGame(game.id), () => navigate(`/games${state?.list ?? ""}`, { replace: true }))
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

function GameHeader({
  game,
  onSelect,
  reload,
}: {
  game: GameDetail;
  onSelect: (ply: number) => void;
  reload: () => void;
}) {
  const { state } = useLocation() as { state: { list?: string } | null };
  const { story } = game;
  return (
    <header className="game-header">
      {/* The notice shares the line of the link, so the board does not move when it goes away. */}
      <div>
        <Link to={`/games${state?.list ?? ""}`}>Volver a Partidas</Link>
        {game.refining && (
          <span className="muted small refining" role="status">
            <span className="spinner spinner-small" aria-hidden="true" /> Análisis rápido: lo estoy
            afinando y alguna insignia puede cambiar.
          </span>
        )}
      </div>
      <h1>
        {HEADLINES[game.user_result]} {game.opponent}
      </h1>
      <p className="muted" title={game.opening ?? undefined}>
        {openingName(game.opening)} con {game.user_color === "white" ? "blancas" : "negras"},{" "}
        {formatTimeControl(game.time_control)}, {formatDay(game.played_at)}
        {game.url && (
          <>
            {" · "}
            <a href={game.url} target="_blank" rel="noreferrer">
              ver en {PLATFORM_LABELS[game.platform]}
            </a>
          </>
        )}
      </p>
      {game.platform === "pgn" && <ImportedGameActions game={game} reload={reload} />}
      {story && (
        <p className="game-story">
          <Moves text={story.text} />{" "}
          {story.ply !== null && (
            <button type="button" className="link-button" onClick={() => onSelect(story.ply!)}>
              Ver ese momento
            </button>
          )}
        </p>
      )}
      {game.exercises > 0 && (
        <Link to={`/games/${game.id}/practice`} state={state} className="button">
          Practicar esta partida: {game.exercises} {game.exercises === 1 ? "error" : "errores"}
        </Link>
      )}
    </header>
  );
}

/** A player next to the board: rating, accuracy, and material in the position shown. */
function PlayerBar({ game, color, fen }: { game: GameDetail; color: Color; fen: string }) {
  const isUser = color === game.user_color;
  const elo = isUser ? game.user_elo : game.opponent_elo;
  const accuracy = isUser ? game.summary?.accuracy : game.summary?.opponent_accuracy;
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
      {accuracy != null && (
        <span>
          Precisión <strong>{formatNumber(accuracy)}</strong>
        </span>
      )}
    </div>
  );
}

/** The current move in a few lines of fixed height, so the move list below hardly moves. */
function MoveStrip({
  move,
  game,
  path,
}: {
  move: GameMove | undefined;
  game: GameDetail;
  path: string; // moves already played on the board to show the reason, if any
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
  const failed = a !== null && a.classification !== "ok" && move.by_user;
  return (
    <section className="move-strip">
      <div className="move-strip-head">
        {a && <MoveBadge badge={a.badge} size={32} />}
        <div>
          <h2>
            <Moves text={`${move.label}${move.san}`} />
          </h2>
          <span className="muted">{a ? BADGES[a.badge].label : "Sin análisis del motor"}</span>{" "}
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
        ) : (
          game.book?.exit_ply === move.ply && (
            <Moves text={bookExitText(game.book)} color={move.color} />
          )
        )}
      </p>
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
