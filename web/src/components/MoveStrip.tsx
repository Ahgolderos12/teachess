import { BADGES } from "../badges";
import { formatThinking, secondsSpent } from "../clock";
import type { GameDetail, GameMove } from "../types";
import { LevelTag } from "./LevelTag";
import { MoveBadge } from "./MoveBadge";
import { Moves } from "./Moves";
import { RollingNumber } from "./RollingNumber";

/** The current move: its accuracy, the player's chances after it, and how good it was. */
export function MoveStrip({
  move,
  game,
}: {
  move: GameMove | undefined;
  game: GameDetail;
}) {
  const a = move?.analysis ?? null;
  const evaluation = move ? a?.eval_after : game.start_eval;
  const white = evaluation?.white_win_pct;
  const win = white === undefined ? null : Math.round(game.user_color === "white" ? white : 100 - white);
  const of = move ? `${move.ply} ${move.fen_after}` : "start";
  return (
    <section className="move-strip">
      {game.analyzed_depth !== null && (
        <div className="move-figures">
          <div>
            <RollingNumber of={of} value={win} suffix=" %" />
            <span>Tu prob. de ganar</span>
          </div>
          <div>
            <RollingNumber of={of} value={a ? Math.round(a.accuracy) : null} />
            <span>Precisión de la jugada</span>
          </div>
        </div>
      )}
      {move && <MoveText move={move} game={game} />}
    </section>
  );
}

function MoveText({ move, game }: { move: GameMove; game: GameDetail }) {
  const a = move.analysis;
  const tried = game.moves[move.ply - 1] !== move; // in a variation: nobody spent time on it
  const spent = tried ? null : secondsSpent(game.moves, move.ply, game.time_control);
  return (
    <div className="move-strip-head">
      {a && <MoveBadge badge={a.badge} size={32} />}
      <div>
        <div className="move-strip-name">
          <h2>
            <Moves text={`${move.label}${move.san}`} />
          </h2>
          <LevelTag level={a?.level} rival={!move.by_user} />
        </div>
        <span className="muted">
          {a ? BADGES[a.badge].label : move.pending ? "Stockfish está pensando…" : "Sin análisis del motor"}
          {spent !== null && ` en ${formatThinking(spent)}`}
        </span>
      </div>
    </div>
  );
}
