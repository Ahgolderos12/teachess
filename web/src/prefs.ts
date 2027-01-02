import { useSyncExternalStore } from "react";

/** Choices about how things are shown. The browser remembers them, so each device has its own. */
const DEFAULTS = {
  bestArrow: false, // the best move of every position, in the analysis
  nextArrow: true, // the best next move, on the analysis board
  tactics: true, // what each move creates, drawn when passing over it
  celebrate: true, // light and chime on the brilliant moves
  ignoreSilent: true, // sounds also with an iPhone on silent, which stops other apps' music
  askThought: true, // "¿Qué te pasó?", one tap, after each exercise
};
export type Pref = keyof typeof DEFAULTS;

const chosen = new Map<Pref, boolean>();
const listeners = new Set<() => void>();

export function getPref(name: Pref): boolean {
  let value = chosen.get(name);
  if (value === undefined) {
    value = DEFAULTS[name];
    try {
      const stored = localStorage.getItem(`teachess.${name}`);
      if (stored !== null) value = stored === "1";
    } catch {
      // Private windows may refuse storage.
    }
    chosen.set(name, value);
  }
  return value;
}

export function setPref(name: Pref, value: boolean) {
  chosen.set(name, value);
  try {
    localStorage.setItem(`teachess.${name}`, value ? "1" : "0");
  } catch {
    // The choice lasts until the page is closed.
  }
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

export const usePref = (name: Pref) => useSyncExternalStore(subscribe, () => getPref(name));
