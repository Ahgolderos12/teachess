import { useEffect, useState } from "react";

import { api } from "../api";
import { useAsync } from "../hooks";
import type { GameDetail } from "../types";

const NOTICE_MS = 3000;

/**
 * The analysis as a link that anyone can open. It is asked for in advance: a browser only lets
 * a page copy or share right after a click.
 */
export function ShareButton({ game }: { game: GameDetail }) {
  const link = useAsync(() => api.gameLink(game.id), [game.id, game.analyzed_depth]);
  const [notice, setNotice] = useState<"copied" | "byHand" | null>(null);
  useEffect(() => {
    if (notice !== "copied") return;
    const timer = window.setTimeout(() => setNotice(null), NOTICE_MS);
    return () => window.clearTimeout(timer);
  }, [notice]);
  if (link.error) return null; // not a game that fits in a link
  const url = link.data;

  const share = async () => {
    if (!url) return;
    const touch = window.matchMedia("(pointer: coarse)").matches;
    if (touch && navigator.share) {
      try {
        await navigator.share({ title: `${game.white} contra ${game.black}`, url });
        return;
      } catch (error) {
        if (error instanceof DOMException && error.name === "AbortError") return; // changed their mind
      }
    }
    try {
      await navigator.clipboard.writeText(url);
      setNotice("copied");
    } catch {
      setNotice("byHand");
    }
  };

  return (
    <>
      <button
        type="button"
        className="outside-link share-button"
        onClick={share}
        disabled={!url}
        data-copied={notice === "copied" || undefined}
        aria-label={notice === "copied" ? "Enlace copiado" : "Compartir"}
        title="Cualquiera con el enlace ve la partida y su análisis, sin instalar nada"
      >
        <svg viewBox="0 0 16 16" aria-hidden="true">
          <path d="M8 10V1.5M4.8 4.5L8 1.5l3.2 3M4.5 7H3v7.5h10V7h-1.5" />
        </svg>
        <span>{notice === "copied" ? "Enlace copiado" : "Compartir"}</span>
      </button>
      {notice === "byHand" && url && (
        <label className="share-link">
          Copia este enlace
          <input readOnly value={url} onFocus={(e) => e.target.select()} autoFocus />
        </label>
      )}
    </>
  );
}
