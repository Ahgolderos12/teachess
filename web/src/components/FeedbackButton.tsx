import { useRef, useState } from "react";
import { useLocation } from "react-router-dom";

import { feedbackMessage, issueLink, whatsappLink } from "../feedback";
import { NavIcon } from "./NavIcon";

/** Phones and tablets have their own sheet to send a text with any app. */
function hasShareSheet(): boolean {
  return typeof navigator.share === "function" && window.matchMedia("(pointer: coarse)").matches;
}

/** In the menu: write an opinion and send it with WhatsApp or another app. */
export function FeedbackButton({ version, hint }: { version?: string; hint?: string }) {
  const { pathname } = useLocation();
  const dialog = useRef<HTMLDialogElement>(null);
  const [words, setWords] = useState("");
  const [note, setNote] = useState<string | null>(null);
  const release = import.meta.env.VITE_RELEASE as string | undefined; // only on the public page
  const message = feedbackMessage(words, pathname, release ? `web ${release}` : version);
  const empty = !words.trim();
  const close = () => dialog.current?.close();

  const share = async () => {
    try {
      await navigator.share({ text: message });
      setNote("Gracias por tu opinión.");
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") return; // they closed the sheet
      setNote("No se pudo abrir el menú de compartir. Copia el texto y envíalo tú.");
    }
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(message);
      setNote("Copiado. Pégalo donde quieras enviarlo.");
    } catch {
      setNote("El navegador no deja copiar. Selecciona el texto y cópialo tú.");
    }
  };

  return (
    <>
      <button
        type="button"
        className="rail-toggle rail-feedback"
        title={hint}
        aria-label="Enviar opinión"
        onClick={() => {
          setNote(null);
          dialog.current?.showModal();
        }}
      >
        <NavIcon name="feedback" />
        <span className="nav-text">Enviar opinión</span>
      </button>
      <dialog
        ref={dialog}
        className="feedback"
        aria-labelledby="feedback-title"
        onClick={(event) => event.target === dialog.current && close()}
      >
        <div className="feedback-body">
          <h2 id="feedback-title">¿Qué te parece Teachess?</h2>
          <p className="muted">
            Cuenta qué te gusta, qué falla o qué echas en falta. Lo envías tú: elige el chat de quien
            te pasó Teachess.
          </p>
          <textarea
            rows={5}
            value={words}
            onChange={(event) => {
              setWords(event.target.value);
              setNote(null);
            }}
            aria-label="Tu opinión"
            placeholder="Escribe aquí…"
          />
          <p className="muted small">Se añade la versión y la pantalla en la que estás. Nada de tus partidas.</p>
          <div className="feedback-actions">
            {hasShareSheet() ? (
              <button type="button" className="button" disabled={empty} onClick={() => void share()}>
                Enviar
              </button>
            ) : (
              <button
                type="button"
                className="button"
                disabled={empty}
                onClick={() => window.open(whatsappLink(message), "_blank", "noopener")}
              >
                Enviar por WhatsApp
              </button>
            )}
            <button type="button" className="button button-secondary" disabled={empty} onClick={() => void copy()}>
              Copiar
            </button>
            <button type="button" className="button button-secondary" onClick={close}>
              Cerrar
            </button>
          </div>
          <p className="small" role="status">
            {note}
          </p>
          {!empty && (
            <p className="muted small">
              ¿No conoces a quien lo hizo?{" "}
              <a href={issueLink(message)} target="_blank" rel="noreferrer">
                Publícala en GitHub
              </a>{" "}
              (hace falta cuenta y la verá cualquiera).
            </p>
          )}
        </div>
      </dialog>
    </>
  );
}
