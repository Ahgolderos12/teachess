import { type ReactNode, useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";

import { api } from "../api";
import { openingName, winPct } from "../format";
import { useAsync } from "../hooks";
import { advice, branches, follow, moveWords, numbered, sideToMove, toneOf } from "../openingTree";
import { useSyncFinished } from "../sync";
import type { Color, OpeningTree, TreeMove, TreePosition } from "../types";
import { Alert, Loading } from "./common";
import { MiniBoard } from "./MiniBoard";
import { Moves } from "./Moves";
import { RecentGames } from "./RecentGames";

const LEVELS = 3; // columns of the map; the last one is left out in a narrow window
const MOST = [6, 4, 3]; // branches of each box, by column

const gamesText = (games: number) => `${games} ${games === 1 ? "partida" : "partidas"}`;
const moverOf = (ply: number): Color => (ply % 2 ? "black" : "white");

/** What the player does in each position and how it goes, step by step or as a map. */
export function OpeningTreeView({
  user,
  color,
  query,
  sides,
}: {
  user: string;
  color: Color;
  query: string;
  sides: ReactNode; // chooses the colour; it goes beside the two ways of seeing the tree
}) {
  const tree = useAsync(() => api.openingTree(user, color, query), [], `openings-tree:${user}:${color}?${query}`);
  useSyncFinished(tree.reload);
  if (tree.error) return <Alert kind="error">{tree.error}</Alert>;
  if (!tree.data) return <Loading label="Montando tu árbol…" />;
  if (!tree.data.positions.length) {
    return (
      <>
        <div className="tree-tools">{sides}</div>
        <p className="muted">No hay partidas con estos filtros.</p>
      </>
    );
  }
  return <Tree tree={tree.data} color={color} sides={sides} />;
}

/** The address as it is now: the router renders a moment later, too late for two quick presses. */
const address = () => new URLSearchParams(window.location.search);
const lineIn = (params: URLSearchParams) => (params.get("line") ?? "").split(" ").filter(Boolean);

function Tree({ tree, color, sides }: { tree: OpeningTree; color: Color; sides: ReactNode }) {
  const [params, setParams] = useSearchParams();
  const steps = follow(tree, lineIn(params));
  const asMap = params.get("as") === "map";
  const top = useRef<HTMLDivElement>(null);
  const [pointed, setPointed] = useState<string | null>(null);
  const line = steps.map((s) => s.move.san);
  const position = steps.at(-1)?.position ?? tree.positions[0]!;
  const ply = steps.length;
  const mine = sideToMove(position.fen) === color;

  // Each move is a step in the browser's history, so its back button goes back one move.
  const go = (to: string[]) => {
    setPointed(null);
    const next = address();
    if (to.length) next.set("line", to.join(" "));
    else next.delete("line");
    setParams(next);
  };
  const show = (as: string) => {
    const next = address();
    if (as) next.set("as", as);
    else next.delete("as");
    setParams(next, { replace: true });
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || (e.target as HTMLElement).closest("input, select, textarea")) return;
      const now = follow(tree, lineIn(address()));
      const played = now.map((s) => s.move.san);
      const usual = (now.at(-1)?.position ?? tree.positions[0]!).moves[0];
      if (e.key === "ArrowLeft" && played.length) go(played.slice(0, -1));
      else if (e.key === "ArrowRight" && usual) go([...played, usual.san]);
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  return (
    <div className={asMap ? "tree tree-as-map" : "tree"}>
      <div className="tree-tools">
        {sides}
        <div className="opening-periods" role="group" aria-label="Cómo ver el árbol">
        <button type="button" aria-pressed={!asMap} onClick={() => show("")}>
          Paso a paso
        </button>
        <button type="button" aria-pressed={asMap} onClick={() => show("map")}>
          Mapa
        </button>
        </div>
      </div>
      <div className="tree-board" ref={top}>
        <MiniBoard
          fen={position.fen}
          lastMove={steps.at(-1)?.move.uci}
          orientation={color}
          label={ply ? `Posición tras ${moveWords(line.at(-1)!)}` : "Posición inicial"}
        >
          <MoveArrows moves={position.moves} color={color} pointed={pointed} />
        </MiniBoard>
        <div className="tree-nav">
          <button type="button" className="button button-secondary" disabled={!ply} onClick={() => go([])}>
            Inicio
          </button>
          <button type="button" className="button button-secondary" disabled={!ply} onClick={() => go(line.slice(0, -1))}>
            Atrás
          </button>
        </div>
      </div>
      <section className="tree-side">
        <h2>{ply ? (steps.at(-1)!.opening ? openingName(steps.at(-1)!.opening) : "Sin nombre") : "Posición inicial"}</h2>
        {ply > 0 && (
          <div className="tree-line" role="group" aria-label="Jugadas hasta aquí">
            {line.map((san, i) => (
              <button key={i} type="button" aria-current={i === ply - 1} onClick={() => go(line.slice(0, i + 1))}>
                <Moves text={i % 2 ? san : numbered(i, san)} color={moverOf(i)} />
              </button>
            ))}
          </div>
        )}
        <p>
          Ganas el <strong>{winPct(position)}&nbsp;%</strong> de {gamesText(position.games)}.
        </p>
        <Bar tally={position} />
        {!asMap && (
          <Steps position={position} ply={ply} mine={mine} opening={steps.at(-1)?.opening ?? null} tree={tree} onPoint={setPointed} onPick={(san) => go([...line, san])} />
        )}
        {asMap && position.recent.length > 0 && <RecentGames games={recentOf(tree, position)} />}
      </section>
      {asMap && (
        <MoveMap
          tree={tree}
          position={position}
          ply={ply}
          color={color}
          onPick={(more) => {
            go([...line, ...more]);
            top.current?.scrollIntoView({ block: "nearest" }); // its box may be far down the map
          }}
        />
      )}
    </div>
  );
}

const recentOf = (tree: OpeningTree, position: TreePosition) =>
  position.recent.flatMap((id) => tree.games[id] ?? []);

/** The moves from a position as a list, with what stands out of them. */
function Steps({
  position,
  ply,
  mine,
  opening,
  tree,
  onPoint,
  onPick,
}: {
  position: TreePosition;
  ply: number;
  mine: boolean;
  opening: string | null;
  tree: OpeningTree;
  onPoint: (san: string | null) => void;
  onPick: (san: string) => void;
}) {
  const named = (san: string) => <Moves text={numbered(ply, san)} color={moverOf(ply)} />;
  const tip = advice(position, mine);
  return (
    <>
      {position.moves.length > 0 && <h3>{mine ? "Qué juegas tú" : "Qué te juegan"}</h3>}
      {tip && "hard" in tip && (
        <p>
          La que más te cuesta es {named(tip.hard.san)}: pierdes {tip.hard.losses} de {tip.hard.games}.
        </p>
      )}
      {tip && "usual" in tip && tip.better && (
        <p>
          Sueles jugar {named(tip.usual.san)}, pero ganas más con {named(tip.better.san)}: el {winPct(tip.better)}&nbsp;%
          frente al {winPct(tip.usual)}&nbsp;%.
        </p>
      )}
      <ul className="tree-moves">
        {position.moves.map((m) => {
          const reached = tree.positions[m.to]?.opening;
          const news = reached && openingName(reached) !== openingName(opening) ? openingName(reached) : null;
          return (
            <li key={m.san}>
              <button
                type="button"
                onClick={() => onPick(m.san)}
                onPointerEnter={() => onPoint(m.san)}
                onPointerLeave={() => onPoint(null)}
              >
                <strong className="tree-san">{named(m.san)}</strong>
                <span className="tree-words">
                  <span>
                    {moveWords(m.san)}
                    {news && <span className="muted"> · {news}</span>}
                  </span>
                  <Bar tally={m} />
                </span>
                <span className="opening-row-figure">
                  <strong>{winPct(m)}&nbsp;%</strong>
                  <span>{gamesText(m.games)}</span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      {position.moves.length === 0 && <p>Desde aquí cada una de tus partidas siguió un camino distinto.</p>}
      {position.moves.length > 0 && position.once > 0 && (
        <p className="muted">
          {position.once === 1
            ? "En otra partida salió una jugada que no se ha repetido."
            : `En otras ${position.once} partidas salieron jugadas que no se han repetido.`}
        </p>
      )}
      <RecentGames games={recentOf(tree, position)} />
    </>
  );
}

/** The next moves as columns: each box is the board after the move, with the move in words. */
function MoveMap({
  tree,
  position,
  ply,
  color,
  onPick,
}: {
  tree: OpeningTree;
  position: TreePosition;
  ply: number;
  color: Color;
  onPick: (line: string[]) => void;
}) {
  if (!position.moves.length) return <p className="tree-map-end">Desde aquí cada una de tus partidas siguió un camino distinto.</p>;
  const { rest } = branches(position, MOST[0]!);
  return (
    <section className="tree-map" aria-label="Mapa de jugadas">
      <p>Cada casilla es el tablero después de esa jugada. Pulsa una para seguir por ahí.</p>
      <p className="tree-key">
        <span>
          <i className="tree-tone-good" /> Ganas más
        </span>
        <span>
          <i className="tree-tone-even" /> Igualado
        </span>
        <span>
          <i className="tree-tone-bad" /> Pierdes más
        </span>
        <span>
          <i className="tree-tone-few" /> Pocas partidas
        </span>
      </p>
      <div className="tree-heads" aria-hidden="true">
        {Array.from({ length: LEVELS }, (_, i) => (
          <span key={i}>{moverOf(ply + i) === color ? (i ? "Tú respondes" : "Tú juegas") : i ? "Tu rival responde" : "Tu rival juega"}</span>
        ))}
      </div>
      <Branches tree={tree} position={position} ply={ply} level={0} color={color} before={[]} onPick={onPick} />
      {rest > 0 && <p className="muted">Otras {gamesText(rest)} siguieron con jugadas menos habituales: están en «Paso a paso».</p>}
    </section>
  );
}

function Branches({
  tree,
  position,
  ply,
  level,
  color,
  before,
  onPick,
}: {
  tree: OpeningTree;
  position: TreePosition;
  ply: number;
  level: number;
  color: Color;
  before: string[];
  onPick: (line: string[]) => void;
}) {
  return (
    <ul className="tree-branches">
      {branches(position, MOST[level]!).shown.map((m) => {
        const next = tree.positions[m.to]!;
        const line = [...before, m.san];
        return (
          <li key={m.san}>
            <button type="button" className={`tree-box tree-tone-${toneOf(m)}`} onClick={() => onPick(line)}>
              <MiniBoard fen={next.fen} lastMove={m.uci} orientation={color} />
              <span>
                <strong>{moveWords(m.san)}</strong>
                {next.opening && <span>{openingName(next.opening)}</span>}
                <span>
                  Ganas {m.wins} de {m.games}
                </span>
              </span>
            </button>
            {level + 1 < LEVELS && next.moves.length > 0 && (
              <Branches tree={tree} position={next} ply={ply + 1} level={level + 1} color={color} before={line} onPick={onPick} />
            )}
          </li>
        );
      })}
    </ul>
  );
}

function Bar({ tally }: { tally: Pick<TreeMove, "wins" | "draws" | "losses"> }) {
  const parts = [
    ["win", tally.wins],
    ["draw", tally.draws],
    ["loss", tally.losses],
  ] as const;
  return (
    <span className="result-bar" aria-hidden="true">
      {parts.map(([kind, count]) => count > 0 && <span key={kind} className={`result-seg seg-${kind}`} style={{ flexGrow: count }} />)}
    </span>
  );
}

const MOST_ARROWS = 5;

/** The usual moves on the board: the thicker, the more often. Long ones go under the short ones. */
function MoveArrows({ moves, color, pointed }: { moves: TreeMove[]; color: Color; pointed: string | null }) {
  const centre = (square: string) => {
    const [x, y] = [square.charCodeAt(0) - 97, 8 - Number(square[1])];
    return color === "white" ? [x * 45 + 22.5, y * 45 + 22.5] : [(7 - x) * 45 + 22.5, (7 - y) * 45 + 22.5];
  };
  const shown = moves.filter((m, i) => i < MOST_ARROWS || m.san === pointed);
  const most = moves[0]?.games ?? 1;
  const arrows = shown.map((m) => {
    const [x1, y1] = centre(m.uci.slice(0, 2)) as [number, number];
    const [x2, y2] = centre(m.uci.slice(2, 4)) as [number, number];
    const length = Math.hypot(x2 - x1, y2 - y1);
    const [ux, uy] = [(x2 - x1) / length, (y2 - y1) / length];
    const width = 4 + (7 * m.games) / most;
    const [bx, by] = [x2 - ux * width * 2, y2 - uy * width * 2];
    const wing = width * 1.25;
    const head = `M${x2} ${y2}L${bx - uy * wing} ${by + ux * wing}L${bx + uy * wing} ${by - ux * wing}z`;
    return { m, length, width, head, x1, y1, bx, by };
  });
  return (
    <g className="tree-arrows">
      {arrows
        .sort((a, b) => b.length - a.length)
        .map(({ m, width, head, x1, y1, bx, by }) => (
          <g key={m.san} opacity={pointed === null || pointed === m.san ? 1 : 0.2}>
            <line x1={x1} y1={y1} x2={bx} y2={by} strokeWidth={width} />
            <path d={head} />
          </g>
        ))}
    </g>
  );
}
