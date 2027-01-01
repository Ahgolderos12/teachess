import { useEffect, useRef, useState } from "react";

import { dismissInstall, install, useInstall } from "../install";
import { saveCopy } from "../local/client";
import { CrownIcon } from "./TeacherIcon";

/** Opens by itself on a phone's browser and offers to put Teachess on the home screen. */
export function InstallNotice() {
  const { way, open, installed, hasGames } = useInstall();
  const dialog = useRef<HTMLDialogElement>(null);
  const shown = open && (way !== null || installed);
  useEffect(() => {
    if (!shown) return;
    dialog.current?.showModal();
    dialog.current?.focus(); // not the cross, which would open with its focus ring
  }, [shown]);
  if (!shown) return null;

  return (
    <dialog
      ref={dialog}
      className="install"
      tabIndex={-1}
      aria-labelledby="install-title"
      onClose={dismissInstall}
      onClick={(event) => event.target === dialog.current && dismissInstall()}
    >
      <div className="install-body">
        <div className="install-head">
          <span className="install-icon">
            <CrownIcon />
          </span>
          <h2 id="install-title">{installed ? "Teachess ya está instalado" : "Instala Teachess"}</h2>
          <button type="button" className="install-close" onClick={dismissInstall} aria-label="Cerrar">
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        </div>
        {installed ? (
          <p>Cierra esta pestaña y ábrelo desde su icono. Tus partidas ya están ahí.</p>
        ) : way === "button" ? (
          <>
            <p>Se abre desde su icono, a pantalla completa y con tus mismas partidas.</p>
            <button type="button" className="button button-gold" onClick={() => void install()}>
              Instalar
            </button>
          </>
        ) : way === "menu" ? (
          <ol>
            <li>Abre el menú del navegador.</li>
            <li>
              Toca <b>Añadir a pantalla de inicio</b> o <b>Instalar</b>.
            </li>
          </ol>
        ) : (
          <>
            <p>Son tres toques: Apple no deja hacerlo con uno.</p>
            <ol>
              <li>
                <b>Compartir</b> <ShareIcon /> (o dentro del menú «···»)
              </li>
              <li>
                <b>Añadir a pantalla de inicio</b>
              </li>
              <li>
                <b>Añadir</b>
              </li>
            </ol>
            {hasGames && <TakeGames />}
          </>
        )}
      </div>
    </dialog>
  );
}

/** On an iPhone the app does not see what Safari keeps. */
function TakeGames() {
  const [error, setError] = useState<string | null>(null);
  const save = () =>
    saveCopy().catch((reason: unknown) =>
      setError(reason instanceof Error ? reason.message : String(reason)),
    );
  return (
    <>
      <p>
        La app puede abrirse vacía: escribe tu usuario y tus partidas se descargan otra vez. Si
        quieres conservar tus ejercicios y notas, guarda una copia y ábrela en Partidas, «Importar».
      </p>
      <button type="button" className="button button-on-dark" onClick={() => void save()}>
        Guardar una copia
      </button>
      {error && <p role="alert">No se ha podido guardar: {error}</p>}
    </>
  );
}

function ShareIcon() {
  return (
    <svg className="install-share" viewBox="0 0 24 24" aria-hidden="true">
      <path d="M12 15V3M8 7l4-4 4 4M8 10.5H5.5v10h13v-10H16" />
    </svg>
  );
}
