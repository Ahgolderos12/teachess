/** Setting up a position by hand: pieces by square, turn and castling, to and from a FEN. */
import type { Color } from "./types";

export type Placement = Record<string, string>; // square → piece as in a FEN: "K", "p"

export interface Setup {
  pieces: Placement;
  turn: Color;
  castling: string; // those wanted, of "KQkq"
  passant: string; // square, or "-"
  number: string; // of the move, kept from the game it comes from
}

const FILES = "abcdefgh";
export const EMPTY_BOARD: Placement = { e1: "K", e8: "k" };

export function parseSetup(fen: string): Setup {
  const [rows = "", turn, castling = "-", passant = "-", , number = "1"] = fen.split(" ");
  const pieces: Placement = {};
  rows.split("/").forEach((row, index) => {
    let file = 0;
    for (const char of row) {
      if (/\d/.test(char)) file += Number(char);
      else {
        pieces[`${FILES[file]}${8 - index}`] = char;
        file += 1;
      }
    }
  });
  return { pieces, turn: turn === "b" ? "black" : "white", castling: castling.replace("-", ""), passant, number };
}

const HOME: [right: string, king: string, rook: string][] = [
  ["K", "e1", "h1"],
  ["Q", "e1", "a1"],
  ["k", "e8", "h8"],
  ["q", "e8", "a8"],
];

/** The castlings the king and the rooks still allow by where they stand. */
export function possibleCastling(pieces: Placement): string {
  return HOME.filter(([right, king, rook]) => {
    const white = right === right.toUpperCase();
    return pieces[king] === (white ? "K" : "k") && pieces[rook] === (white ? "R" : "r");
  })
    .map(([right]) => right)
    .join("");
}

/** Squares where a pawn could be taken en passant by the side to move. */
export function possiblePassant(pieces: Placement, turn: Color): string[] {
  const [own, rival, row, behind, origin] = turn === "white" ? ["P", "p", 5, 6, 7] : ["p", "P", 4, 3, 2];
  return [...FILES]
    .filter((file, i) => {
      const beside = [FILES[i - 1], FILES[i + 1]].some((f) => f && pieces[`${f}${row}`] === own);
      return pieces[`${file}${row}`] === rival && !pieces[`${file}${behind}`] && !pieces[`${file}${origin}`] && beside;
    })
    .map((file) => `${file}${behind}`);
}

export function toFen({ pieces, turn, castling, passant, number }: Setup): string {
  const rows = [8, 7, 6, 5, 4, 3, 2, 1].map((row) =>
    [...FILES]
      .map((file) => pieces[`${file}${row}`] ?? "1")
      .join("")
      .replace(/1+/g, (gap) => String(gap.length)),
  );
  const rights = [...possibleCastling(pieces)].filter((right) => castling.includes(right)).join("");
  const taken = possiblePassant(pieces, turn).includes(passant) ? passant : "-";
  return `${rows.join("/")} ${turn === "white" ? "w" : "b"} ${rights || "-"} ${taken} 0 ${number}`;
}

/** Puts a piece on a square, or clears it (`piece` null). A second king moves the first. */
export function put(pieces: Placement, square: string, piece: string | null): Placement {
  const next = { ...pieces };
  if (piece?.toLowerCase() === "k") {
    for (const [at, other] of Object.entries(next)) if (other === piece) delete next[at];
  }
  if (piece) next[square] = piece;
  else delete next[square];
  return next;
}

export function movePiece(pieces: Placement, from: string, to: string): Placement {
  const piece = pieces[from];
  return piece && from !== to ? put(put(pieces, from, null), to, piece) : pieces;
}
