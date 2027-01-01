import { winPct } from "./format";
import { ENOUGH_GAMES } from "./openings";
import type { Color, OpeningTree, TreeMove, TreePosition } from "./types";

/** A move already followed and the position it reaches. */
export interface TreeStep {
  move: TreeMove;
  position: TreePosition;
  opening: string | null; // the latest opening that got its name on the way
}

/** The moves of a line that the player has met, until the first one they have not. */
export function follow(tree: OpeningTree, line: string[]): TreeStep[] {
  const steps: TreeStep[] = [];
  let position = tree.positions[0];
  for (const san of line) {
    const move = position?.moves.find((m) => m.san === san);
    const next = move && tree.positions[move.to];
    if (!move || !next) break;
    steps.push({ move, position: next, opening: next.opening ?? steps.at(-1)?.opening ?? null });
    position = next;
  }
  return steps;
}

export const sideToMove = (fen: string): Color => (fen.split(" ")[1] === "b" ? "black" : "white");

/** "3. Bb5" or "3...Nf6"; `ply` counts the moves played before. */
export function numbered(ply: number, san: string): string {
  const move = Math.floor(ply / 2) + 1;
  return ply % 2 ? `${move}...${san}` : `${move}. ${san}`;
}

const PIECES: Record<string, string> = { K: "Rey", Q: "Dama", R: "Torre", B: "Alfil", N: "Caballo" };

/** A move in words, for whoever does not read notation: "Caballo a f3", "Alfil come en c6". */
export function moveWords(san: string): string {
  const check = san.endsWith("#") ? " y mate" : san.endsWith("+") ? " y jaque" : "";
  if (san.startsWith("O-O-O")) return `Enroque largo${check}`;
  if (san.startsWith("O-O")) return `Enroque corto${check}`;
  const square = /([a-h][1-8])(?:=[QRBN])?[+#]?$/.exec(san)?.[1] ?? "";
  const crowned = /=([QRBN])/.exec(san)?.[1];
  const crown = crowned ? ` y corona ${PIECES[crowned]!.toLowerCase()}` : "";
  return `${PIECES[san[0]!] ?? "Peón"} ${san.includes("x") ? "come en" : "a"} ${square}${crown}${check}`;
}

export type Tone = "good" | "even" | "bad" | "few";

/** How a move goes; with too few games, nothing can be said. */
export function toneOf(move: TreeMove): Tone {
  if (move.games < ENOUGH_GAMES) return "few";
  const pct = winPct(move);
  if (pct >= 55) return "good";
  return pct < 45 ? "bad" : "even";
}

const CLEARLY = 10; // points: a smaller difference is chance

/** What the player usually does here, or what costs them most of what they meet. */
export function advice(
  position: TreePosition,
  mine: boolean,
): { usual: TreeMove; better: TreeMove | null } | { hard: TreeMove } | null {
  const [usual] = position.moves;
  if (!usual) return null;
  const known = position.moves.filter((m) => m.games >= ENOUGH_GAMES);
  if (mine) {
    const best = [...known].sort((a, b) => winPct(b) - winPct(a))[0];
    const better = best && best !== usual && winPct(best) >= winPct(usual) + CLEARLY ? best : null;
    return { usual, better };
  }
  const hard = known.filter((m) => m.losses > m.wins).sort((a, b) => b.losses - b.wins - (a.losses - a.wins))[0];
  return hard ? { hard } : null;
}

/** Branches worth a place in the map, and the games of the ones left out. */
export function branches(position: TreePosition, most: number): { shown: TreeMove[]; rest: number } {
  const shown = position.moves.filter((m) => m.games >= position.games * 0.04).slice(0, most);
  return { shown, rest: position.games - shown.reduce((sum, m) => sum + m.games, 0) };
}
