import { useSyncExternalStore } from "react";

import { api } from "./api";
import type { GameRow } from "./types";

type Game = Pick<GameRow, "id" | "favorite">;

/** What was marked since the page opened: newer than the games already loaded. */
let marked: ReadonlyMap<number, boolean> = new Map();
const listeners = new Set<() => void>();

function mark(id: number, favorite: boolean) {
  marked = new Map(marked).set(id, favorite);
  listeners.forEach((listener) => listener());
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

/** Tells whether a game is a favourite, right after marking it too. */
export function useFavorites() {
  const now = useSyncExternalStore(subscribe, () => marked);
  return (game: Game) => now.get(game.id) ?? game.favorite ?? false;
}

export function setFavorite(id: number, favorite: boolean) {
  mark(id, favorite);
  api.setFavorite(id, favorite).catch(() => mark(id, !favorite)); // not saved: do not pretend
}
