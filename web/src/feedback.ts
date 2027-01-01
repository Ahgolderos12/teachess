/** What a friend thinks of Teachess. Nothing is sent from here: they send it, with their own app. */

const SCREENS: [RegExp, string][] = [
  [/^\/$/, "Hoy"],
  [/^\/games\/\d+\/practice$/, "Practicar una partida"],
  [/^\/games\/\d+$/, "Análisis de una partida"],
  [/^\/games$/, "Partidas"],
  [/^\/openings$/, "Aperturas"],
  [/^\/stats/, "Progreso"],
  [/^\/teacher$/, "Teacher"],
  [/^\/import$/, "Importar"],
];

const ISSUES = "https://github.com/ahgolderos12/teachess/issues/new";

export function screenName(pathname: string): string | null {
  return SCREENS.find(([path]) => path.test(pathname))?.[1] ?? null;
}

/** The message as it is sent. The last line helps to find what it talks about. */
export function feedbackMessage(words: string, pathname: string, version?: string): string {
  const screen = screenName(pathname);
  const about = [`Teachess${version ? ` ${version}` : ""}`, screen && `pantalla: ${screen}`];
  return `${words.trim()}\n\n(${about.filter(Boolean).join(" · ")})`;
}

/** WhatsApp, without a number: whoever sends it chooses the chat. */
export function whatsappLink(message: string): string {
  return `https://wa.me/?text=${encodeURIComponent(message)}`;
}

export function issueLink(message: string): string {
  return `${ISSUES}?title=${encodeURIComponent("Opinión sobre Teachess")}&body=${encodeURIComponent(message)}`;
}
