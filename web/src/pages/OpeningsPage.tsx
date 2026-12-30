import { useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";

import { api } from "../api";
import { Alert, Loading } from "../components/common";
import { MiniBoard } from "../components/MiniBoard";
import { Moves } from "../components/Moves";
import { OpeningReplay } from "../components/OpeningChip";
import { RecordBar } from "../components/RecordBar";
import { formatDate, formatNumber, lineText, openingName, winPct } from "../format";
import { useAsync } from "../hooks";
import { useStatus } from "../status";
import type { Color, PlayerOpening } from "../types";

const SIDES: { color: Color; title: string }[] = [
  { color: "white", title: "Con blancas" },
  { color: "black", title: "Con negras" },
];
const START = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
const OUTCOMES = { win: "Victoria", draw: "Tablas", loss: "Derrota" };

/** Every opening the player has used: how it starts and how it goes for them. */
export function OpeningsPage() {
  const { status } = useStatus();
  const [params] = useSearchParams();
  const user = params.get("user") ?? status?.users[0];
  const openings = useAsync(() => (user ? api.openings(user) : Promise.resolve([])), [user]);
  const chosen = `${params.get("opening")}-${params.get("color")}`;

  if (openings.error) return <Alert kind="error">{openings.error}</Alert>;
  if (!openings.data || !status) return <Loading label="Cargando tus aperturas…" />;
  return (
    <section className="openings">
      <header className="page-header">
        <h1>Aperturas</h1>
      </header>
      {openings.data.length === 0 && (
        <p>
          Aquí saldrán las aperturas de tus partidas. <Link to="/import">Importar partidas</Link>
        </p>
      )}
      {SIDES.map(({ color, title }) => {
        const rows = openings.data!.filter((o) => o.color === color);
        if (rows.length === 0) return null;
        return (
          <section key={color}>
            <h2>{title}</h2>
            <div className="opening-cards">
              {rows.map((o) => (
                <OpeningCard key={o.opening} opening={o} chosen={chosen === `${o.opening}-${o.color}`} />
              ))}
            </div>
          </section>
        );
      })}
    </section>
  );
}

function OpeningCard({ opening: o, chosen }: { opening: PlayerOpening; chosen: boolean }) {
  const [playing, setPlaying] = useState(false);
  const card = useRef<HTMLElement>(null);
  useEffect(() => {
    if (chosen) card.current?.scrollIntoView({ block: "center" });
  }, [chosen]);
  const last = o.line.at(-1);
  return (
    <article ref={card} className={chosen ? "opening-card opening-card-chosen" : "opening-card"}>
      <div onPointerEnter={() => setPlaying(true)} onPointerLeave={() => setPlaying(false)}>
        {playing && o.line.length > 0 ? (
          <OpeningReplay line={o.line} color={o.color} />
        ) : (
          <MiniBoard fen={last?.fen ?? START} lastMove={last?.uci} orientation={o.color} />
        )}
      </div>
      <div className="opening-card-text">
        <h3>{openingName(o.opening)}</h3>
        {o.line.length > 0 && (
          <p className="muted">
            <Moves text={lineText(START, o.line.map((m) => m.san))} />
          </p>
        )}
        <p>
          <strong className="depth-figure">{winPct(o)} %</strong> de victorias en {o.games}{" "}
          {o.games === 1 ? "partida" : "partidas"}
          {o.accuracy !== null && <>, con {formatNumber(o.accuracy, 0)} de precisión media</>}
        </p>
        <RecordBar record={o} />
        <ul className="opening-games">
          {o.recent.map((g) => (
            <li key={g.game_id}>
              <Link to={`/games/${g.game_id}`} title={`${OUTCOMES[g.outcome]}, ${formatDate(g.played_at)}`}>
                <span className={`outcome-dot seg-${g.outcome}`} aria-hidden="true" />
                <span className="sr-only">{OUTCOMES[g.outcome]} contra</span> {g.opponent}
              </Link>
            </li>
          ))}
        </ul>
      </div>
    </article>
  );
}
