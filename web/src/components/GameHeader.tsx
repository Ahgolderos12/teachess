import type { ReactNode } from "react";
import { Link, useLocation } from "react-router-dom";

import { PLATFORM_LABELS } from "../format";
import type { GameDetail, GameInsights } from "../types";
import { SHARED } from "../local/shared";
import { FavoriteButton } from "./FavoriteButton";
import { GameHeaderFacts } from "./GameFacts";
import { Moves } from "./Moves";
import { OpeningChip } from "./OpeningChip";
import { ShareButton } from "./ShareButton";

export function GameHeader({
  game,
  insights,
  children,
}: {
  game: GameDetail;
  insights: GameInsights | null;
  children?: ReactNode; // actions of games imported by hand
}) {
  const { state } = useLocation() as { state: { list?: string } | null };
  return (
    <header className="game-header">
      {/* The players are beside the board: the name of the game is only for screen readers. */}
      <h1 className="sr-only">Partida contra {game.opponent}</h1>
      {!SHARED && (
        <Link
          to={`/games${state?.list ?? ""}`}
          className="back-link back-link-icon"
          aria-label="Volver a Partidas"
          title="Volver a Partidas"
        >
          <svg viewBox="0 0 10 16" aria-hidden="true">
            <path d="M8 2L2 8l6 6" />
          </svg>
        </Link>
      )}
      <OpeningChip
        name={game.opening}
        family={SHARED ? null : (insights?.opening.family ?? null)}
        color={game.user_color}
        line={insights?.opening.line ?? []}
        record={insights?.opening.record ?? null}
      />
      <GameHeaderFacts game={game} />
      <div className="game-actions">
        {!SHARED && <FavoriteButton game={game} />}
        {game.url && <SiteLink url={game.url} platform={game.platform === "pgn" ? "chesscom" : game.platform} />}
        {!SHARED && game.analyzed_depth !== null && <ShareButton game={game} />}
      </div>
      {/* It shares the line, so the board does not move when it goes away. */}
      {!SHARED && game.refining && game.analyzed_depth !== null && (
        <span
          className="muted small refining"
          role="status"
          title="Análisis rápido: lo estoy afinando y alguna insignia puede cambiar."
        >
          <span className="spinner spinner-small" aria-hidden="true" /> Afinando el análisis…
        </span>
      )}
      {children}
    </header>
  );
}

const PAWN = "M12 2.5a4 4 0 0 1 2.6 7l1.9 1.8h-2.3c.2 3.6 1.4 5.6 3.8 7.2v3H6v-3c2.400-1.6 3.600-3.600 3.800-7.200H7.500l1.900-1.800A4 4 0 0 1 12 2.500z";
const KNIGHT = "M8 21.5h11v-2.6c0-2.9-.8-3.9.2-6.900s-1.2-7.500-6.200-8.500L12 1.5 10.400 4 5.800 9.400 4.600 12.800 7 14.4l4.400-2.4c0 3-4.600 4.200-3.400 9.500z";

/** The game on its site: the piece that stands for it, with an arrow that says it leads out. */
function SiteLink({ url, platform }: { url: string; platform: "chesscom" | "lichess" }) {
  const name = PLATFORM_LABELS[platform];
  return (
    <a className={`site-link site-${platform}`} title={`Verla en ${name}`} href={url} target="_blank" rel="noreferrer">
      <svg viewBox="0 0 24 24" aria-hidden="true" className="site-mark">
        {/* Our own drawing of a pawn and a knight, not the sites' logos. */}
        <path d={platform === "chesscom" ? PAWN : KNIGHT} />
      </svg>
      <svg viewBox="0 0 12 12" aria-hidden="true" className="site-arrow">
        <path d="M3 9l6-6M4 3h5v5" />
      </svg>
      <span className="sr-only">Verla en {name} (se abre en otra pestaña)</span>
    </a>
  );
}

/** A drawn game was not decided: it only had a biggest swing. */
export function turningLabel(game: GameDetail): string {
  return game.user_result === "win" || game.user_result === "loss" ? "Aquí se decidió" : "El mayor vuelco";
}

/** Keeps a figure and its % on the same line. */
function unbroken(text: string): string {
  return text.replace(/ %/g, "\u00a0%");
}

/** What decided the game, between how it got there and what came of it. */
export function GameStory({ game, onSelect }: { game: GameDetail; onSelect: (ply: number) => void }) {
  const { story } = game;
  if (!story) return null;
  const move = story.ply ? game.moves[story.ply - 1] : undefined;
  const own = (white: number) => Math.round(game.user_color === "white" ? white : 100 - white);
  return (
    <section className="story" aria-label="Resumen de la partida">
      {story.before && (
        <div className="story-side">
          <h2>Cómo se llegó</h2>
          <p>
            <Moves text={unbroken(story.before)} />
          </p>
        </div>
      )}
      {move?.analysis ? (
        <button type="button" className="story-moment" onClick={() => onSelect(move.ply)} title="Verlo en el tablero">
          <span className="story-moment-text">
            <span className="story-label">{turningLabel(game)}</span>
            <strong>
              <Moves text={`${move.label}${move.san}`} />
              {!move.by_user && " de tu rival"}
            </strong>
          </span>
          <span className="story-moment-side">
            <span className="story-win">
              {own(move.analysis.eval_before.white_win_pct)}
              <svg viewBox="0 0 20 12" aria-label="a" role="img">
                <path d="M1 6h17M13 1l5 5-5 5" />
              </svg>
              {own(move.analysis.eval_after.white_win_pct)} %
            </span>
            <span>tu prob. de ganar</span>
          </span>
        </button>
      ) : (
        <div className="story-moment">
          <span className="story-moment-text">
            <span className="story-label">Sin un momento decisivo</span>
            <strong>{story.text}</strong>
          </span>
        </div>
      )}
      <div className="story-side">
        <h2>Cómo acabó</h2>
        <p>
          <Moves text={unbroken(story.after)} />
        </p>
      </div>
    </section>
  );
}
