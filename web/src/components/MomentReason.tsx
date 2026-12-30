import { sideToMove } from "../format";
import { otherColor } from "../moves";
import type { GameMoment } from "../types";
import { Moves } from "./Moves";

/** Why the move that decided a game failed; nothing if there is no stored reason. `brief` leaves out the final aside. */
export function MomentReason({ moment, brief = false }: { moment: GameMoment; brief?: boolean }) {
  if (!moment.why) return null;
  const replier = sideToMove(moment.fen) === "w" ? "white" : "black";
  const why = brief ? moment.why.replace(/ \([^()]*\)\.$/, ".") : moment.why;
  return <Moves text={why} color={moment.names_best ? otherColor(replier) : replier} />;
}
