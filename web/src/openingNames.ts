import names from "../../src/teachess/patterns/opening_names.json";

const plain = (text: string) =>
  text
    .normalize("NFD")
    .replace(/[\u0300-\u036f'’]/g, "")
    .replace(/-/g, " ")
    .toLowerCase();

const NAMES = (names as [start: string, family: string, name: string][]).map(([start, , name]) => [plain(start), name] as const);

const KINDS: Record<string, string> = {
  Opening: "Apertura",
  Defense: "Defensa",
  Defence: "Defensa",
  Game: "Apertura",
  Gambit: "Gambito",
  Attack: "Ataque",
  System: "Sistema",
};

/**
 * Name of an opening in Spanish, without its variation. The common ones are in the list shared with
 * the server (opening_names.py), which also decides what counts as the same opening; of the others
 * only the kind is translated ("Zaire Defense" is "Defensa Zaire").
 */
export function openingName(name: string | null): string {
  if (!name) return "Apertura desconocida";
  const start = plain(name);
  const known = NAMES.find(([prefix]) => start.startsWith(prefix));
  if (known) return known[1];
  const [, whose, kind] = /^([^:]+?) (Opening|Defen[sc]e|Game|Gambit|Attack|System)\b/.exec(name) ?? [];
  return whose && kind ? `${KINDS[kind]} ${whose}` : name;
}
