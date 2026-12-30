import type { ReactNode } from "react";
import { Link, useLocation } from "react-router-dom";

import { formatDate, formatTimeControl, PLATFORM_LABELS } from "../format";
import { explanationColor } from "../moves";
import type { GameDetail, GameInsights } from "../types";
import { Moves } from "./Moves";
import { OpeningChip } from "./OpeningChip";

const HEADLINES: Record<GameDetail["user_result"], string> = {
  win: "Victoria contra",
  loss: "Derrota contra",
  draw: "Tablas con",
  unknown: "Partida contra",
};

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
      {/* The notice shares the line of the link, so the board does not move when it goes away. */}
      <div>
        <Link to={`/games${state?.list ?? ""}`} className="back-link">
          <svg viewBox="0 0 10 16" aria-hidden="true">
            <path d="M8 2L2 8l6 6" />
          </svg>
          Partidas
        </Link>
        {game.refining && (
          <span className="muted small refining" role="status">
            <span className="spinner spinner-small" aria-hidden="true" /> Análisis rápido: lo estoy
            afinando y alguna insignia puede cambiar.
          </span>
        )}
      </div>
      <div className="game-title">
        <h1>
          {HEADLINES[game.user_result]} {game.opponent}
        </h1>
        {game.exercises > 0 && (
          <Link to={`/games/${game.id}/practice`} state={state} className="button">
            Practicar {game.exercises} {game.exercises === 1 ? "error" : "errores"}
          </Link>
        )}
      </div>
      <div className="game-facts">
        <OpeningChip
          name={game.opening}
          family={insights?.opening.family ?? null}
          color={game.user_color}
          line={insights?.opening.line ?? []}
          record={insights?.opening.record ?? null}
        />
        <dl>
          <div>
            <dt>Fecha</dt>
            <dd>{formatDate(game.played_at)}</dd>
          </div>
          <div>
            <dt>Ritmo</dt>
            <dd>{formatTimeControl(game.time_control)}</dd>
          </div>
          <div>
            <dt>Jugaste con</dt>
            <dd>{game.user_color === "white" ? "Blancas" : "Negras"}</dd>
          </div>
        </dl>
        {game.url && (
          <a className="outside-link" href={game.url} target="_blank" rel="noreferrer">
            {PLATFORM_LABELS[game.platform]}
            <svg viewBox="0 0 16 16" aria-hidden="true">
              <path d="M6 3H3v10h10v-3M9 2h5v5M14 2L7.5 8.5" />
            </svg>
            <span className="sr-only">(se abre en otra pestaña)</span>
          </a>
        )}
      </div>
      {children}
    </header>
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
        <button type="button" className="story-moment" onClick={() => onSelect(move.ply)}>
          <span className="story-moment-text">
            <span className="story-label">{turningLabel(game)}</span>
            <strong>
              <Moves text={`${move.label}${move.san}`} />
              {!move.by_user && " de tu rival"}
            </strong>
            {story.why && move.analysis.explanation && <Moves text={story.why} color={explanationColor(move.analysis.explanation, move.color)} />}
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
            <span className="story-go">Verlo en el tablero</span>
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
