import { type CSSProperties, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation, useNavigate, useParams, useSearchParams } from "react-router-dom";

import { api } from "../api";
import { refreshCached } from "../cache";
import { clocksAt } from "../clock";
import { AnalysisReplay } from "../components/AnalysisReplay";
import { EvalBar, LAST_MOVE, MoveList, WinChart } from "../components/analysis";
import { Board } from "../components/Board";
import { ArrowIcon, BoardBar, usePhone } from "../components/BoardBar";
import { LineSteps } from "../components/BoardViews";
import { Star } from "../components/FavoriteButton";
import { setFavorite, useFavorites } from "../favorites";
import { PLATFORM_LABELS } from "../format";
import { SHARED } from "../local/shared";
import { Alert, JobProgress, Loading } from "../components/common";
import { GameDepth } from "../components/GameDepth";
import { GameHeader, turningLabel } from "../components/GameHeader";
import { AccuracyDuel, BadgeCounts, GameRatings } from "../components/gameSummary";
import { MoveStrip } from "../components/MoveStrip";
import { ExplanationText, Moves } from "../components/Moves";
import { NavIcon } from "../components/NavIcon";
import { PlayerBar } from "../components/PlayerBar";
import { scrollWithin, uciSquares } from "../format";
import { useAsync } from "../hooks";
import { firstView, judgedMove, showMove, type View, withBestArrow } from "../marks";
import type { Arrival } from "../opening";
import { setPref, usePref } from "../prefs";
import { useStatus } from "../status";
import { useSync, useSyncProgress } from "../sync";
import { useTeacherGame, useTeacherMove } from "../teacher";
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

export function GamePage() {
  const { id } = useParams();
  return <Game key={id} id={Number(id)} />;
}

export function Game({ id: gameId }: { id: number }) {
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

  const { reload: reloadStatus } = useStatus();
  const { state } = useLocation() as { state: Arrival | null };
  const navigate = useNavigate();
  const [job, setJob] = useState(state?.job ?? null); // of a game just pasted
  // Whoever opens a game without analysis sees it being made, and to the end.
  const [replay, setReplay] = useState<"no" | "playing" | "seen">("no");
  if (replay === "no" && game.data?.analyzed_depth === null && (game.data.refining || job)) setReplay("playing");
  if (replay === "no" && game.data && state?.play) setReplay("playing");

  if (game.error) {
    return (
      <Alert kind="error">
        {game.error} <Link to="/games">Volver a tus partidas</Link>
      </Alert>
    );
  }
  if (!game.data) return <Loading label="Cargando la partida…" />;
  if (replay === "playing") {
    return (
      <AnalysisReplay
        game={game.data}
        job={job}
        onAnalyzed={() => {
          game.reload();
          reloadStatus();
          refresh();
        }}
        onEnd={() => {
          setReplay("seen");
          // Once: not again when reloading the page or coming back to it.
          if (state?.play) navigate(".", { replace: true, state: null });
        }}
      />
    );
  }
  // A new side starts the view afresh: board, critical moments and all.
  return (
    <GameView
      key={`${game.data.id}-${game.data.user_color}`}
      game={game.data}
      reload={game.reload}
      job={job}
      onAnalyse={(asked) => {
        setJob(asked);
        setReplay("playing");
      }}
    />
  );
}

function GameView({
  game,
  reload,
  job,
  onAnalyse,
}: {
  game: GameDetail;
  reload: () => void;
  job: Job<AnalysisResult> | null;
  onAnalyse: (job: Job<AnalysisResult>) => void;
}) {
  const { status, reload: reloadStatus } = useStatus();
  const { refresh: refreshSync } = useSync();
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
  const bestArrow = usePref("bestArrow");
  const tactics = usePref("tactics");
  const [orientation, setOrientation] = useState<Color>(game.user_color);
  const [jobError, setJobError] = useState<string | null>(null);
  const boardRef = useRef<HTMLDivElement>(null);
  const phone = usePhone();
  const favorite = useFavorites()(game);
  const insights = useAsync<GameInsights | null>(
    () => (analyzed ? api.gameInsights(game.id) : Promise.resolve(null)),
    [game],
  );

  const analysis = move?.analysis ?? null;
  useTeacherMove(game.id, analysis && !exploring ? current : null);
  useTeacherGame(game.id, game.exercises ?? 0);
  const shown = useMemo(() => {
    if (!move) return null;
    const judged = judgedMove(move);
    const drawn = showMove(tactics ? judged : { ...judged, created: null }, asked ?? firstView(judged.explanation, critical), reasonStep);
    return judged.failed || bestArrow ? withBestArrow(drawn, judged.bestUci) : drawn;
  }, [move, asked, critical, reasonStep, bestArrow, tactics]);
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

  const toggleBestArrow = () => setPref("bestArrow", !bestArrow);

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
      onAnalyse(await api.startAnalysis({ game_id: game.id }));
    } catch (err) {
      setJobError(messageOf(err));
    }
  };

  const clocks = clocksAt(moves, current, game.time_control);

  return (
    <div className="game-page">
      <GameHeader game={game} insights={insights.data}>
        {game.platform === "pgn" && !SHARED && <ImportedGameActions game={game} reload={reload} />}
      </GameHeader>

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

          <BoardBar
            start={() => goTo(0)}
            back={() => show(back)}
            forward={() => show(forward)}
            end={() => show(lineEnd)}
            atStart={!move}
            atEnd={atEnd}
            position={variation ? `Variante ${cursor.at}/${variation.moves.length}` : `${current}/${moves.length}`}
            actions={[
              {
                label: "Girar el tablero",
                icon: "⇅",
                onClick: () => setOrientation((o) => (o === "white" ? "black" : "white")),
              },
              ...(SHARED
                ? []
                : [
                    {
                      label: "Llevar esta posición al tablero de análisis",
                      to: `/board?${new URLSearchParams({ fen: boardFen, side: orientation })}`,
                      icon: <NavIcon name="board" />,
                    },
                  ]),
              // The header of a phone has no room for these two.
              ...(phone && !SHARED
                ? [
                    {
                      label: favorite ? "Quitar de favoritas" : "Guardar en favoritas",
                      pressed: favorite,
                      onClick: () => setFavorite(game.id, !favorite),
                      icon: <Star />,
                    },
                  ]
                : []),
              ...(phone && game.url
                ? [{ label: `Verla en ${PLATFORM_LABELS[game.platform === "pgn" ? "chesscom" : game.platform]}`, href: game.url, icon: <ExternalIcon /> }]
                : []),
              ...(analyzed || exploring
                ? [
                    {
                      label: "Ver siempre la mejor jugada",
                      title: "Señala siempre la mejor jugada con una flecha. En las imprecisiones y los errores sale aunque esté apagado",
                      pressed: bestArrow,
                      onClick: toggleBestArrow,
                      icon: <ArrowIcon />,
                    },
                  ]
                : []),
            ]}
            views={
              analyzed || exploring
                ? {
                    shown,
                    // Drawn on its own, the first press puts it into words instead of closing it.
                    onChange: (next) => setView(next === "game" && shown?.view === "why" && !asked ? "why" : next),
                    onStep: setReasonStep,
                  }
                : null
            }
          />
          {phone && shown?.line && <LineSteps line={shown.line} onStep={setReasonStep} />}
          {asked === "why" && shown?.view === "why" && move?.analysis?.explanation && (
            <p className="why-text">
              <ExplanationText explanation={move.analysis.explanation} mover={move.color} />
            </p>
          )}
          {variation && move && (
            <VariationBar
              move={move}
              error={line.error}
              engine={Boolean(status?.stockfish)}
              onExit={() => goTo(current)}
            />
          )}
        </div>

        <div className="game-now">
          <MoveStrip move={move} game={game} />
          {analyzed && (
            <section className="game-chart" aria-label="Cómo cambió la partida">
              <WinChart
                start={game.start_eval}
                moves={moves}
                user={game.user_color}
                current={current}
                turning={game.story?.ply ? { ply: game.story.ply, label: turningLabel(game) } : null}
                onSelect={goTo}
              />
            </section>
          )}
        </div>
        {analyzed && (
          <div className="game-verdicts">
            <AccuracyDuel game={game} />
            <BadgeCounts
              moves={moves}
              user={game.user_color}
              current={current}
              onSelect={(ply) => goTo(ply, true)}
            />
            <GameRatings game={game} />
          </div>
        )}

        <div className="side-column">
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

const ExternalIcon = () => (
  <svg className="arrow-icon" viewBox="0 0 16 16" aria-hidden="true">
    <path d="M7 3H3v10h10V9M9 3h4v4M13 3L7.5 8.5" />
  </svg>
);
