import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";

import { api } from "../api";
import { phoneOf } from "../install";
import { gaveUp, linkOf, looksLikeGame, readWaiting, saveWaiting, type Waiting } from "../paste";
import { useStatus } from "../status";
import { useSync } from "../sync";
import type { AnalysisResult, Job } from "../types";
import { Alert, JobProgress } from "./common";

const LOOK_EVERY_MS = 20_000; // only in Teachess: Chess.com is asked by the sync, at its own pace

interface PasteContextValue {
  paste: () => void;
  waiting: Waiting | null;
  arrived: number | null; // the awaited game, when the player has moved to another screen
  late: boolean;
  forget: () => void;
}

const PasteContext = createContext<PasteContextValue>({
  paste: () => undefined,
  waiting: null,
  arrived: null,
  late: false,
  forget: () => undefined,
});

type Work = { gameId: number; job: Job<AnalysisResult> };

/** A game copied on Chess.com opens analysed: with the button, with Ctrl+V or dropping its file. */
export function PasteProvider({ children }: { children: ReactNode }) {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const { reload: reloadStatus } = useStatus();
  const { syncNow, refresh: refreshSync } = useSync();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [work, setWork] = useState<Work | null>(null);
  const [waiting, setWaiting] = useState(readWaiting);
  const [arrived, setArrived] = useState<number | null>(null);
  const [late, setLate] = useState(false);
  const askedFrom = useRef(pathname); // where the player was: opening a game must not interrupt

  const close = useCallback(() => {
    setOpen(false);
    setError(null);
    setWork(null);
  }, []);

  const wait = useCallback((next: Waiting | null) => {
    saveWaiting(next);
    setWaiting(next);
    setArrived(null);
    setLate(false);
  }, []);

  const show = useCallback(
    (gameId: number) => {
      close();
      reloadStatus();
      refreshSync();
      navigate(`/games/${gameId}`);
    },
    [close, navigate, refreshSync, reloadStatus],
  );

  const send = useCallback(
    async (text: string) => {
      setError(null);
      setSending(true);
      askedFrom.current = window.location.pathname;
      try {
        const { waiting_for, game_id, job } = await api.pasteGame(text);
        if (game_id === null) {
          wait({ number: waiting_for ?? "", since: Date.now() });
          syncNow();
          close();
        } else {
          wait(null);
          if (job) {
            setWork({ gameId: game_id, job });
            setOpen(true);
          } else show(game_id);
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
        setOpen(true);
      } finally {
        setSending(false);
      }
    },
    [close, show, syncNow, wait],
  );

  /** One tap when the browser lets the page read what was copied; if not, the box to paste it. */
  const paste = useCallback(async () => {
    setError(null);
    let copied = "";
    try {
      copied = await navigator.clipboard.readText();
    } catch {
      // Not allowed, or an old browser.
    }
    if (looksLikeGame(copied)) await send(copied);
    else setOpen(true);
  }, [send]);

  useEffect(() => {
    const onPaste = (event: ClipboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target?.closest?.("input, textarea, [contenteditable]")) return;
      const text = event.clipboardData?.getData("text") ?? "";
      if (looksLikeGame(text)) void send(text);
    };
    const hasFile = (event: DragEvent) => event.dataTransfer?.types.includes("Files") ?? false;
    const onDragOver = (event: DragEvent) => {
      if (hasFile(event)) event.preventDefault();
    };
    const onDrop = (event: DragEvent) => {
      const file = event.dataTransfer?.files[0];
      // The import page and the copy of the data have their own file fields.
      if (!file || (event.target as HTMLElement).closest?.("input")) return;
      event.preventDefault();
      if (/\.pgn$/i.test(file.name)) void file.text().then(send);
    };
    document.addEventListener("paste", onPaste);
    document.addEventListener("dragover", onDragOver);
    document.addEventListener("drop", onDrop);
    return () => {
      document.removeEventListener("paste", onPaste);
      document.removeEventListener("dragover", onDragOver);
      document.removeEventListener("drop", onDrop);
    };
  }, [send]);

  // The awaited game: look whether the sync has brought it.
  useEffect(() => {
    if (!waiting || arrived !== null || late) return;
    let current = true;
    const look = async () => {
      if (gaveUp(waiting, Date.now())) return setLate(true);
      const found = await api.pasteGame(linkOf(waiting)).catch(() => null);
      if (!current || found?.game_id == null) return;
      if (window.location.pathname !== askedFrom.current) return setArrived(found.game_id);
      wait(null);
      if (found.job) {
        setWork({ gameId: found.game_id, job: found.job });
        setOpen(true);
      } else show(found.game_id);
    };
    const timer = window.setInterval(() => void look(), LOOK_EVERY_MS);
    return () => {
      current = false;
      window.clearInterval(timer);
    };
  }, [waiting, arrived, late, show, wait]);

  // Opened from the notice or by hand: there is nothing left to say.
  useEffect(() => {
    if (arrived !== null && pathname === `/games/${arrived}`) wait(null);
  }, [arrived, pathname, wait]);

  return (
    <PasteContext.Provider
      value={{ paste: () => void paste(), waiting, arrived, late, forget: () => wait(null) }}
    >
      {children}
      {open && (
        <PasteDialog
          work={work}
          error={error}
          sending={sending}
          onText={(text) => void send(text)}
          onDone={show}
          onClose={close}
        />
      )}
    </PasteContext.Provider>
  );
}

export function PasteButton({ className }: { className: string }) {
  const { paste } = useContext(PasteContext);
  return (
    <button type="button" className={className} onClick={paste}>
      Pegar partida
    </button>
  );
}

/** While Chess.com has not published the game of a link. */
export function WaitingNotice() {
  const { waiting, arrived, late, forget } = useContext(PasteContext);
  if (!waiting) return null;
  return (
    <Alert kind={arrived !== null ? "success" : "info"}>
      {arrived !== null ? (
        <>
          Ya está la partida que esperabas. <Link to={`/games/${arrived}`}>Abrirla</Link>
        </>
      ) : late ? (
        <>
          Ha pasado una hora y Chess.com no ha publicado esa partida entre las tuyas. Comprueba que
          sea tuya, o copia su PGN y pégalo.
        </>
      ) : (
        <>
          Esperando a que Chess.com publique tu partida: se abrirá sola. El enlace no trae las
          jugadas; para verla ya, copia su PGN y pégalo.
        </>
      )}{" "}
      <button type="button" className="link-button" onClick={forget}>
        {late || arrived !== null ? "Cerrar" : "Dejar de esperar"}
      </button>
    </Alert>
  );
}

function PasteDialog({
  work,
  error,
  sending,
  onText,
  onDone,
  onClose,
}: {
  work: Work | null;
  error: string | null;
  sending: boolean;
  onText: (text: string) => void;
  onDone: (gameId: number) => void;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [text, setText] = useState("");
  useEffect(() => dialog.current?.showModal(), []);
  const phone = phoneOf(navigator.userAgent, navigator.maxTouchPoints);

  return (
    <dialog
      ref={dialog}
      className="paste"
      aria-labelledby="paste-title"
      onClose={onClose}
      onClick={(event) => event.target === dialog.current && onClose()}
    >
      <div className="paste-body">
        <header>
          <h2 id="paste-title">{work ? "Analizando tu partida" : "Analiza la partida que acabas de jugar"}</h2>
          <button type="button" className="install-close" onClick={onClose} aria-label="Cerrar">
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        </header>
        {work ? (
          <JobProgress
            job={work.job}
            onFinish={() => onDone(work.gameId)}
          />
        ) : (
          <>
            <p>
              {phone === "ios" ? (
                <>
                  En la app de Chess.com, abre el análisis de la partida, toca <b>Opciones</b> y{" "}
                  <b>Compartir</b>, y copia el <b>PGN</b>.
                </>
              ) : phone === "android" ? (
                <>
                  En la app de Chess.com, abre la partida, toca <b>Más</b> u <b>Opciones</b>, elige{" "}
                  <b>Exportar PGN</b> o <b>Compartir</b>, y cópialo.
                </>
              ) : (
                <>
                  En Chess.com, pulsa <b>Compartir</b> en la partida, abre la pestaña <b>PGN</b> y
                  copia el texto. En Teachess basta con Ctrl+V en cualquier pantalla.
                </>
              )}
            </p>
            {error && <Alert kind="error">{error}</Alert>}
            <label className="field">
              Pega aquí la partida
              <textarea
                value={text}
                rows={4}
                spellCheck={false}
                disabled={sending}
                placeholder="PGN o enlace de la partida"
                onChange={(e) => setText(e.target.value)}
                onPaste={(e) => {
                  const pasted = e.clipboardData.getData("text");
                  if (!text.trim() && looksLikeGame(pasted)) onText(pasted);
                }}
              />
            </label>
            <div className="paste-actions">
              <button
                type="button"
                className="button"
                disabled={sending || !text.trim()}
                onClick={() => onText(text)}
              >
                Analizar
              </button>
              <label className="button button-secondary paste-file">
                Abrir archivo PGN
                <input
                  type="file"
                  accept=".pgn,text/plain"
                  onChange={(e) => void e.target.files?.[0]?.text().then(onText)}
                />
              </label>
            </div>
            <p className="muted small">
              Con el enlace también vale, pero no trae las jugadas: se abrirá cuando Chess.com
              publique la partida.
            </p>
          </>
        )}
      </div>
    </dialog>
  );
}
