import { useState } from "react";
import { useLocation } from "react-router-dom";

import { dismissInstall, install, useInstall } from "../install";
import { saveCopy } from "../local/client";
import { useStatus } from "../status";
import { useTeacher } from "../teacher";
import { CrownIcon } from "./TeacherIcon";

/** Offers to put Teachess on the home screen of the phone. It opens by itself only in Hoy. */
export function InstallNotice() {
  const { way, open, asked, installed } = useInstall();
  const { status } = useStatus();
  const { panelOpen } = useTeacher();
  const { pathname } = useLocation();
  if (!open || !status || panelOpen || (!way && !installed)) return null;
  if (pathname !== "/" && !asked) return null;
  const hasGames = status.users.length > 0;

  return (
    <section className="install" aria-label="Instalar Teachess">
      <div className="install-head">
        <span className="install-icon">
          <CrownIcon />
        </span>
        <h2>{installed ? "Teachess ya está instalado" : "Instala Teachess"}</h2>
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
          <ol>
            <li>
              Toca <b>Compartir</b> <ShareIcon />. Si no lo ves, está en el menú de la barra de la
              dirección.
            </li>
            <li>
              Baja y elige <b>Añadir a pantalla de inicio</b>.
            </li>
            <li>
              Toca <b>Añadir</b>.
            </li>
          </ol>
          {hasGames ? <TakeGames /> : <p>Hazlo antes de traer tus partidas: la app las guarda aparte.</p>}
        </>
      )}
    </section>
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
        La app puede abrirse vacía. Escribe en ella tu usuario y tus partidas vuelven a descargarse.
        Para conservar también tus ejercicios y notas, guarda una copia y recupérala en Partidas,
        «Importar».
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
