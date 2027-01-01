import { useSyncExternalStore } from "react";

/**
 * How Teachess looks: the page, the board, the pieces and the arrows. Each browser remembers its
 * own. Colours reach the page as CSS variables on <html>; the first option is the one to start with.
 */
interface Option {
  id: string;
  name: string;
  vars: Record<`--${string}`, string>;
}

const tone = (bg: string, surface: string, surface2: string, border: string, soft: string, muted: string) => ({
  "--bg": bg,
  "--surface": surface,
  "--surface-2": surface2,
  "--border": border,
  "--accent-soft": soft,
  "--muted": muted,
});
const board = (light: string, dark: string, onLight: string, onDark: string) => ({
  "--board-light": light,
  "--board-dark": dark,
  "--board-on-light": onLight, // coordinates
  "--board-on-dark": onDark,
});
/** Fill and outline of the white pieces; fill, outline and inner lines of the black ones. */
const pieces = (white: string, whiteLine: string, black: string, blackLine: string, blackDetail: string) => ({
  "--piece-white": white,
  "--piece-white-line": whiteLine,
  "--piece-black": black,
  "--piece-black-line": blackLine,
  "--piece-black-detail": blackDetail,
});

const INK = "#17201c";

/** Drawn by react-chessboard instead of by us. */
export const CLASSIC = "classic";

export const THEME = {
  tone: [
    { id: "sage", name: "Salvia", vars: tone("#edf2e7", "#fafcf6", "#dde8d8", "#c6d1c3", "#d3e4d1", "#505b55") },
    { id: "cream", name: "Crema", vars: tone("#f6efdf", "#fffcf3", "#ebe2cb", "#d8cdb4", "#dfe6cd", "#5b5a4d") },
    { id: "sand", name: "Arena", vars: tone("#e8dfcd", "#f7f2e6", "#dfd5c0", "#c7baa0", "#d3dabf", "#54503f") },
    { id: "mist", name: "Niebla", vars: tone("#e6ebee", "#f7f9fa", "#d7dfe3", "#bfc9cf", "#cfe0da", "#4f5a5f") },
    { id: "white", name: "Blanco", vars: tone("#ffffff", "#ffffff", "#eaf1e6", "#d6ddd5", "#e0ecdf", "#56615b") },
  ],
  board: [
    { id: "green", name: "Verde", vars: board("#eef1dd", "#6f9c7c", "#3c6148", INK) },
    { id: "wood", name: "Madera", vars: board("#f0dcb8", "#b98a5e", "#7a5230", "#24160b") },
    { id: "blue", name: "Azul", vars: board("#e6edf3", "#7f9fbd", "#3f5f7d", "#111d29") },
    { id: "grey", name: "Gris", vars: board("#e9e9e5", "#9ba19e", "#555b58", "#161a18") },
    { id: "plum", name: "Ciruela", vars: board("#efe6ee", "#a285a6", "#67496c", "#201323") },
  ],
  pieces: [
    { id: "teachess", name: "Teachess", vars: pieces("#ffffff", INK, INK, INK, "#eef1dd") },
    { id: "gold", name: "Oro y verde", vars: pieces("#fddf8b", "#4a3600", "#0f3d31", "#06201a", "#fccb43") },
    { id: "walnut", name: "Marfil y nogal", vars: pieces("#fbf0d9", "#4b2e18", "#56321b", "#2b170a", "#f3dfbd") },
    { id: CLASSIC, name: "Clásicas", vars: {} },
  ],
  // Drawn in components/BoardArrows.tsx.
  arrow: [
    { id: "trail", name: "Estela", vars: {} },
    { id: "lines", name: "Líneas paralelas", vars: {} },
    { id: "gold-trail", name: "Estela dorada", vars: {} },
    { id: "threaded-trail", name: "Estela con hilo", vars: {} },
    { id: "thread", name: "Hilo dorado", vars: {} },
  ],
  // Without the red of the moves that fail.
  best: [
    { id: "green", name: "Verde oscuro", vars: { "--arrow-best": "#155443" } },
    { id: "lime", name: "Verde vivo", vars: { "--arrow-best": "#23983f" } },
    { id: "blue", name: "Azul", vars: { "--arrow-best": "#1668c9" } },
    { id: "teal", name: "Turquesa", vars: { "--arrow-best": "#007f8c" } },
    { id: "black", name: "Negro", vars: { "--arrow-best": INK } },
  ],
  own: [
    { id: "yellow", name: "Amarillo", vars: { "--arrow-own": "#fccb43" } },
    { id: "orange", name: "Naranja", vars: { "--arrow-own": "#f08a1d" } },
    { id: "pink", name: "Rosa", vars: { "--arrow-own": "#dd4f9a" } },
    { id: "blue", name: "Azul", vars: { "--arrow-own": "#2f86dd" } },
    { id: "green", name: "Verde", vars: { "--arrow-own": "#2f9e4f" } },
  ],
} satisfies Record<string, Option[]>;

export type ArrowDesign = "trail" | "lines" | "gold-trail" | "threaded-trail" | "thread";
export type Part = keyof typeof THEME;
const PARTS = Object.keys(THEME) as Part[];

export const options = (part: Part): Option[] => THEME[part];

const key = (part: Part) => `teachess.theme.${part}`;

/** The option with that id; the first one when it is unknown, as after removing one. */
export const optionOf = (part: Part, id: string | null): Option =>
  options(part).find((option) => option.id === id) ?? options(part)[0]!;

const chosen = new Map<Part, string>();
const listeners = new Set<() => void>();

function getTheme(part: Part): string {
  let id = chosen.get(part);
  if (id === undefined) {
    let stored: string | null = null;
    try {
      stored = localStorage.getItem(key(part));
    } catch {
      // Private windows may refuse storage.
    }
    id = optionOf(part, stored).id;
    chosen.set(part, id);
  }
  return id;
}

export function setTheme(part: Part, id: string) {
  chosen.set(part, id);
  try {
    localStorage.setItem(key(part), id);
  } catch {
    // The choice lasts until the page is closed.
  }
  applyTheme();
  for (const listener of listeners) listener();
}

/** Back to how Teachess comes. Returns how to undo it. */
export function resetTheme(): () => void {
  const before = PARTS.map((part) => [part, getTheme(part)] as const);
  for (const part of PARTS) setTheme(part, options(part)[0]!.id);
  return () => before.forEach(([part, id]) => setTheme(part, id));
}

/** Paints the page with what was chosen. Call it before the first render. */
export function applyTheme() {
  for (const part of PARTS) {
    for (const [name, value] of Object.entries(optionOf(part, getTheme(part)).vars)) {
      document.documentElement.style.setProperty(name, value);
    }
  }
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

export const useTheme = (part: Part) => useSyncExternalStore(subscribe, () => getTheme(part));

export const useThemeChanged = () =>
  useSyncExternalStore(subscribe, () => PARTS.some((part) => getTheme(part) !== options(part)[0]!.id));
