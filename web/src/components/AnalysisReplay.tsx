import { useEffect, useMemo, useRef, useState } from "react";

import { api } from "../api";
import { scrollWithin, uciSquares } from "../format";
import { pace, readyUpTo, seenUpTo, worthSeeing } from "../replay";
import type { AnalysisResult, Evaluation, GameDetail, Job, MoveAnalysis } from "../types";
import { EvalBar, LAST_MOVE, MoveList, WinChart } from "./analysis";
import { Board } from "./Board";
import { GameHeader } from "./GameHeader";
import { BadgeCounts } from "./gameSummary";
import { PlayerBar } from "./PlayerBar";
import { useJob } from "../hooks";
import { inGame } from "../variations";

const POLL_MS = 400;
const END_MS = 900; // the whole chart stays a moment before the analysis opens

/**
 * A game played on the board while Stockfish analyses it: the chart, the verdicts and their
 * counts grow with it. `game` may arrive analysed before the end: the rest is then known.
 *
 * It moves also when the system asks for less motion, like `RollingNumber`: Windows does so just
 * by turning its own window animations off, and the player asked for this. It can be skipped.
 */
export function AnalysisReplay({
  game,
  job: started,
  onAnalyzed,
  onEnd,
}: {
  game: GameDetail;
  job: Job<AnalysisResult> | null; // asked for by the player; null: the background analysis
  onAnalyzed: () => void; // it is saved: ask for the whole game
  onEnd: () => void; // it was all seen, skipped or cannot go on
}) {
  const total = game.moves.length;
  const [verdicts, setVerdicts] = useState<ReadonlyMap<number, MoveAnalysis>>(new Map());
  const [start, setStart] = useState<Evaluation | null>(null);
  const [ply, setPly] = useState(0);
  const callbacks = useRef({ onAnalyzed, onEnd });
  callbacks.current = { onAnalyzed, onEnd };
  const over = useRef(false); // the job has ended: what it has not analysed, it will not
  const { error: lost } = useJob(started, (finished) => {
    over.current = true;
    if (finished.status === "error") callbacks.current.onEnd();
  });
  useEffect(() => {
    if (lost) callbacks.current.onEnd(); // e.g. Teachess was closed meanwhile
  }, [lost]);

  // Ask for what is new until the analysis is saved.
  useEffect(() => {
    let timer = 0;
    let stopped = false;
    let known = 0;
    const ask = async () => {
      const last = over.current;
      try {
        const live = await api.liveAnalysis(game.id, known);
        if (stopped) return;
        if (live.analyzed) return callbacks.current.onAnalyzed();
        if (!live.working && (!started || last)) return callbacks.current.onEnd();
        if (live.start_eval) setStart(live.start_eval);
        if (live.moves.length) {
          known = live.moves[live.moves.length - 1]!.ply;
          setVerdicts((all) => new Map([...all, ...live.moves.map((m) => [m.ply, m.analysis] as const)]));
        }
      } catch {
        // No answer this time: the next one brings what is missing.
      }
      if (!stopped) timer = window.setTimeout(ask, POLL_MS);
    };
    void ask();
    return () => {
      stopped = true;
      window.clearTimeout(timer);
    };
  }, [game.id, started]);

  const ready = readyUpTo(game.moves, verdicts);
  const finished = game.analyzed_depth !== null;
  const moves = useMemo(() => seenUpTo(game.moves, verdicts, ply), [game.moves, verdicts, ply]);
  const move = ply ? moves[ply - 1] : undefined;
  const badge = move?.analysis?.badge;

  const ended = finished && ply >= total;
  const advancing = ply < ready;
  useEffect(() => {
    if (!ended && !advancing) return;
    const timer = window.setTimeout(
      () => (ended ? callbacks.current.onEnd() : setPly((at) => at + 1)),
      ended ? END_MS : pace(total, badge),
    );
    return () => window.clearTimeout(timer);
  }, [ended, advancing, ply, total, badge]);

  useEffect(() => {
    const list = document.querySelector<HTMLElement>(".move-list");
    scrollWithin(list, list?.querySelector<HTMLElement>("[aria-current]") ?? null);
  }, [ply]);

  const fen = move?.fen_after ?? game.start_fen;
  const side = game.user_color;
  const rival = side === "white" ? "black" : "white";
  const to = uciSquares(move?.uci);
  const startEval = game.start_eval ?? start;
  return (
    <div className="game-page">
      <GameHeader game={{ ...game, analyzed_depth: null, exercises: 0 }} insights={null} />
      <div className="game-layout game-layout-live">
        <div className="board-column">
          <PlayerBar game={game} color={rival} fen={fen} clocks={null} />
          <div className="board-wrap">
            <EvalBar evaluation={move ? (move.analysis?.eval_after ?? null) : startEval} orientation={side} />
            <div className="board">
              <Board
                silent
                badge={to && worthSeeing(badge) ? { square: to[1], badge: badge! } : null}
                options={{
                  id: "teachess-board",
                  position: fen,
                  boardOrientation: side,
                  squareStyles: Object.fromEntries((to ?? []).map((square) => [square, LAST_MOVE])),
                  animationDurationInMs: Math.min(150, pace(total, undefined) * 0.8),
                }}
              />
            </div>
          </div>
          <PlayerBar game={game} color={side} fen={fen} clocks={null} />
        </div>

        <div className="game-now">
          <section className="live-status">
            <div className="live-status-head">
              <h2>{ply || ready ? "Analizando la partida" : "Preparando el análisis…"}</h2>
              <span className="muted" aria-hidden="true">
                {ply}/{total}
              </span>
            </div>
            <div className="progress" role="progressbar" aria-label="Jugadas analizadas" aria-valuemin={0} aria-valuemax={total} aria-valuenow={ply}>
              <div
                className={`progress-bar ${ply || ready ? "" : "progress-indeterminate"}`}
                style={ply || ready ? { width: `${(ply / Math.max(1, total)) * 100}%` } : undefined}
              />
            </div>
            <button type="button" className="button button-small" onClick={onEnd}>
              {finished ? "Ver el análisis ya" : "Ver la partida mientras tanto"}
            </button>
          </section>
          <section className="game-chart" aria-label="Cómo cambió la partida">
            <WinChart live start={startEval} moves={moves} user={side} current={ply} turning={null} />
          </section>
        </div>
        <div className="game-verdicts">
          <BadgeCounts moves={moves} user={side} current={ply} />
        </div>

        <div className="side-column">
          <section className="moves-section">
            <h2>Jugadas</h2>
            <MoveList moves={moves} book={null} cursor={inGame(ply)} />
          </section>
        </div>
      </div>
    </div>
  );
}
