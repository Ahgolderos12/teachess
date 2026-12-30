import { sideToMove } from "../format";
import { otherColor } from "../moves";
import type { GameMoment } from "../types";
import { Moves } from "./Moves";

/** Why the move that decided a game failed; nothing if there is no stored reason. */
export function MomentReason({ moment }: { moment: GameMoment }) {
  if (!moment.why) return null;
  const replier = sideToMove(moment.fen) === "w" ? "white" : "black";
  return <Moves text={moment.why} color={moment.names_best ? otherColor(replier) : replier} />;
}
