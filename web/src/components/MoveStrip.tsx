import { BADGES } from "../badges";
import { formatThinking, secondsSpent } from "../clock";
import { bookExitText, shortExplanation } from "../format";
import type { Shown } from "../marks";
import type { GameDetail, GameMove } from "../types";
import { LevelTag } from "./LevelTag";
import { MoveBadge } from "./MoveBadge";
import { ExplanationText, Moves } from "./Moves";
import { RollingNumber } from "./RollingNumber";

/** The current move: its accuracy, the player's chances after it, and why it fails. */
export function MoveStrip({
  move,
  game,
  shown,
}: {
  move: GameMove | undefined;
  game: GameDetail;
  shown: Shown | null; // what the board draws, to put it into words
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
      {move && <MoveText move={move} game={game} shown={shown} />}
    </section>
  );
}

function MoveText({ move, game, shown }: { move: GameMove; game: GameDetail; shown: Shown | null }) {
  const a = move.analysis;
  const tried = game.moves[move.ply - 1] !== move; // in a variation: nobody spent time on it
  const spent = tried ? null : secondsSpent(game.moves, move.ply, game.time_control);
  const created = shown?.view === "game" ? move.created?.text : undefined;
  return (
    <>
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
        {a?.explanation && created && <> <Moves text={created} color={move.color} /></>}
      </p>
    </>
  );
}
