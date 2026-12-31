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
  scrollWithin,
  shortExplanation,
  uciSquares,
} from "../format";
import { useAsync } from "../hooks";
import { firstView, type JudgedMove, type Shown, showMove, type View, withBestArrow } from "../marks";
import { material } from "../material";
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
} from "../types";
import { useVariations } from "../useVariations";
import { type Cursor, currentMove, inGame, step } from "../variations";

const BEST_ARROW_KEY = "teachess.bestArrow"; // remembered by the browser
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
  // Opening an old game puts it first in the queue: follow it from now on.
  const { refresh } = useSync();
  const refining = game.data?.refining;
  useEffect(() => {
    if (refining) refresh();
  }, [refining, refresh]);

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

function GameView({ game, reload }: { game: GameDetail; reload: () => void }) {
  const { status, reload: reloadStatus } = useStatus();
  const { refresh: refreshSync } = useSync();
  const { open: openTeacher } = useTeacher();
  const moves = game.moves;
  const analyzed = game.analyzed_depth !== null;
  const [params] = useSearchParams();
  // From the start, to follow how the game got to each mistake; a link to a move opens on it.
  const [initialPly] = useState(() => linkedPly(game, params.get("ply")) ?? 0);
  const line = useVariations({
    moves,
    start: initialPly,
    user: game.user_color,
    gameId: analyzed ? game.id : undefined,
    engine: Boolean(status?.stockfish),
  });
  const { cursor, variations, move } = line;
  const current = cursor.ply; // in a variation, where it leaves the game
  const exploring = cursor.variation !== null;
  // null: the first view of each move, which at a critical moment goes further.
  const [asked, setAsked] = useState<View | null>(null);
  const [critical, setCritical] = useState(true);
  const [reasonStep, setReasonStep] = useState<number | null>(null); // moves of the explanation played
  const [bestArrow, setBestArrow] = useState(() => localStorage.getItem(BEST_ARROW_KEY) === "1");
  const [orientation, setOrientation] = useState<Color>(game.user_color);
  const [job, setJob] = useState<Job<AnalysisResult> | null>(null);
  const [jobError, setJobError] = useState<string | null>(null);
  const boardRef = useRef<HTMLDivElement>(null);
  const insights = useAsync<GameInsights | null>(
    () => (analyzed ? api.gameInsights(game.id) : Promise.resolve(null)),
    [game],
  );

  const analysis = move?.analysis ?? null;
  useTeacherMove(game.id, analysis && !exploring ? current : null);
  const shown = useMemo(() => {
    if (!move) return null;
    const judged = judgedMove(move);
    const drawn = showMove(judged, asked ?? firstView(judged.explanation, critical), reasonStep);
    return judged.failed || bestArrow ? withBestArrow(drawn, judged.bestUci) : drawn;
  }, [move, asked, critical, reasonStep, bestArrow]);
  const position = shown?.position ?? "after";

  const setView = (next: View | null) => {
    setAsked(next);
    setReasonStep(null);
  };
  const { goTo: moveCursor } = line;
  const show = useCallback(
    (target: Cursor, isCritical = false) => {
      moveCursor(target);
      setAsked(null);
      setReasonStep(null);
      setCritical(isCritical);
    },
    [moveCursor],
  );
  const goTo = useCallback(
    (ply: number, isCritical = false) =>
      show(inGame(Math.min(moves.length, Math.max(0, ply))), isCritical),
    [moves.length, show],
  );
  const back = step(moves, variations, cursor, -1);
  const forward = step(moves, variations, cursor, 1);
  const atEnd = forward.ply === cursor.ply && forward.at === cursor.at;
  const variation = variations.find((v) => v.id === cursor.variation);
  const lineEnd = variation ? { ...cursor, at: variation.moves.length } : inGame(moves.length);

  const toggleBestArrow = () => {
    localStorage.setItem(BEST_ARROW_KEY, bestArrow ? "0" : "1");
    setBestArrow(!bestArrow);
  };

  /** Plays on the board shown: in "Mejor", instead of the move; else after it. */
  const onMove = (from: string, to: string): boolean => {
    const parent = position === "before" ? back : cursor;
    if (!line.tryMove(parent, boardFen, from, to)) return false;
    setView(null);
    setCritical(false);
    return true;
  };

  /** From above or below the board: the page moves to it as well. */
  const showOnBoard = (ply: number) => {
    goTo(ply, true);
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const board = boardRef.current;
    const fits = board && board.offsetHeight <= window.innerHeight;
    board?.scrollIntoView({ block: fits ? "nearest" : "start", behavior: still ? "auto" : "smooth" });
  };

  // Keyboard navigation, except while typing. Once inside the moves of an explanation, ← and →
  // follow them; going back past the first one returns to the move.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))) return;
      if (event.ctrlKey || event.altKey || event.metaKey) return;
      const reason = reasonStep !== null ? shown?.line : null;
      const keys: Record<string, () => void> = {
        ArrowLeft: () => (reason ? setReasonStep(reason.at > 0 ? reason.at - 1 : null) : show(back)),
        ArrowRight: () =>
          reason ? setReasonStep(Math.min(reason.sans.length, reason.at + 1)) : show(forward),
        ArrowUp: () => goTo(0),
        ArrowDown: () => show(lineEnd),
        Home: () => goTo(0),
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

  // Keep the current move visible in the move list.
  useEffect(() => {
    const list = document.querySelector<HTMLElement>(".move-list");
    scrollWithin(list, list?.querySelector<HTMLElement>("[aria-current]") ?? null);
  }, [cursor]);

  // The bar describes the position on the board. Along an engine line its evaluation holds, so
  // a board further on keeps that of the position where the line starts.
  const evalBefore = position === "before" || (position === "line" && Boolean(analysis?.explanation?.reveals_best));
  // While Stockfish looks at a new move, the bar keeps the last position it knows.
  const known = analysis ?? (move?.pending ? currentMove(moves, variations, back)?.analysis : null);
  const evaluation: Evaluation | null =
    !move || (!known && back.ply === 0 && exploring)
      ? game.start_eval
      : evalBefore
        ? (known?.eval_before ?? null)
        : (known?.eval_after ?? null);

  // --- board -----------------------------------------------------------------------

  const boardFen = shown?.fen ?? game.start_fen;

  const squareStyles = useMemo(() => {
    const styles: Record<string, CSSProperties> = {};
    if (position === "after") {
      for (const square of uciSquares(move?.uci) ?? []) styles[square] = LAST_MOVE;
    }
    return { ...styles, ...shown?.squareStyles };
  }, [position, move, shown]);

  // The verdict stays on the square the piece moved to, also when showing the best move.
  const badge =
    move && position !== "line" && (analysis || move.pending)
      ? { square: uciSquares(move.uci)![1], badge: analysis?.badge ?? null }
      : null;

  // --- analysis job ----------------------------------------------------------------------

  const analyse = async () => {
    setJobError(null);
    try {
      setJob(await api.startAnalysis({ game_id: game.id }));
    } catch (err) {
      setJobError(messageOf(err));
    }
  };

  const criticalMoves = moves.filter((m) => m.by_user && m.analysis && m.analysis.classification !== "ok");
  const clocks = clocksAt(moves, current, game.time_control);
  const nextCritical = criticalMoves.find((m) => m.ply > current) ?? criticalMoves[0];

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
          ) : game.refining ? (
            <Alert kind="info">
              <span className="spinner spinner-small" aria-hidden="true" /> Analizando esta partida…
            </Alert>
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
            <EvalBar evaluation={evaluation} orientation={orientation} waiting={move?.pending === "first"} />
            <div className="board">
              <Board
                badge={badge}
                icons={shown?.icons}
                options={{
                  id: "teachess-board",
                  position: boardFen,
                  boardOrientation: orientation,
                  arrows: shown?.arrows ?? [],
                  squareStyles,
                  animationDurationInMs: 180,
                }}
                // A board further along an explanation is only there to look at.
                onMove={position === "line" ? undefined : onMove}
              />
            </div>
          </div>
          <PlayerBar game={game} color={orientation} fen={boardFen} clocks={clocks} />

          <div className="board-controls">
            <button type="button" className="icon-button" onClick={() => goTo(0)} disabled={!move} aria-label="Inicio">
              ⏮
            </button>
            <button type="button" className="icon-button" onClick={() => show(back)} disabled={!move} aria-label="Jugada anterior">
              ◀
            </button>
            <span className="ply-indicator">
              {variation ? `Variante ${cursor.at}/${variation.moves.length}` : `${current}/${moves.length}`}
            </span>
            <button type="button" className="icon-button" onClick={() => show(forward)} disabled={atEnd} aria-label="Jugada siguiente">
              ▶
            </button>
            <button type="button" className="icon-button" onClick={() => show(lineEnd)} disabled={atEnd} aria-label="Final">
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
            {(analyzed || exploring) && (
              <>
                <button
                  type="button"
                  className="icon-button"
                  aria-pressed={bestArrow}
                  aria-label="Ver siempre la mejor jugada"
                  onClick={toggleBestArrow}
                  title="Señala siempre la mejor jugada con una flecha verde. En las imprecisiones y los errores sale aunque esté apagado"
                >
                  <svg className="arrow-icon" viewBox="0 0 16 16" aria-hidden="true">
                    <path d="M3 13 12 4M6 4h6v6" />
                  </svg>
                </button>
                <BoardViews shown={shown} onChange={setView} onStep={setReasonStep} />
              </>
            )}
          </div>
          {variation && move && (
            <VariationBar
              move={move}
              error={line.error}
              engine={Boolean(status?.stockfish)}
              onExit={() => goTo(current)}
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
              <CriticalChips moves={criticalMoves} current={current} onSelect={(ply) => goTo(ply, true)} />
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
          <MoveStrip move={move} game={game} shown={shown} />
          <section className="moves-section">
            <h2>Jugadas</h2>
            <MoveList
              moves={moves}
              book={game.book}
              variations={variations}
              cursor={cursor}
              onSelect={show}
              onRemove={line.remove}
            />
          </section>
          {!exploring && analyzed && (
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
  };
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
  const tried = game.moves[move.ply - 1] !== move; // in a variation: nobody spent time on it
  const spent = tried ? null : secondsSpent(game.moves, move.ply, game.time_control);
  const failed = a !== null && a.classification !== "ok" && move.by_user;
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
            {a ? BADGES[a.badge].label : move.pending ? "Stockfish está pensando…" : "Sin análisis del motor"}
            {spent !== null && ` en ${formatThinking(spent)}`}
          </span>{" "}
          <LevelTag level={a?.level} rival={!move.by_user} />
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
          <Moves text={created} color={move.color} />
        ) : (
          !tried && game.book?.exit_ply === move.ply && (
            <Moves text={bookExitText(game.book)} color={move.color} />
          )
        )}
      </p>
      {a?.explanation && created && <p><Moves text={created} color={move.color} /></p>}
    </section>
  );
}

/** Below the board while trying other moves: what Stockfish would answer and the way back. */
function VariationBar({
  move,
  error,
  engine,
  onExit,
}: {
  move: GameMove;
  error: string | null;
  engine: boolean;
  onExit: () => void;
}) {
  const answer = move.analysis?.engine_line;
  return (
    <div className="variation-bar">
      <p className={error ? "error-text" : "muted"} aria-live="polite">
        {error ??
          (!engine ? (
            "Sin Stockfish no se pueden valorar las jugadas que pruebas."
          ) : move.pending === "first" ? (
            "Stockfish está pensando…"
          ) : answer ? (
            <>
              Seguiría <Moves text={answer} />
              {move.pending && " · afinando…"}
            </>
          ) : null)}
      </p>
      <button type="button" className="button button-small" onClick={onExit}>
        Volver a la partida
      </button>
    </div>
  );
}
