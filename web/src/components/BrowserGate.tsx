import { type ReactNode, useEffect, useSyncExternalStore } from "react";

import { getOpening, keepData, onOpening } from "../local/client";
import { Alert, Loading } from "./common";
import { TeacherIcon } from "./TeacherIcon";

/** Waits for the Teachess that runs in the browser, which takes some seconds to open. */
export function BrowserGate({ children }: { children: ReactNode }) {
  const opening = useSyncExternalStore(onOpening, getOpening);
  const ready = "stage" in opening && opening.stage === "ready";
  useEffect(() => {
    if (ready) keepData();
  }, [ready]);
  if (ready) return children;
  return (
    <div className="opening">
      <TeacherIcon />
      <h1>Teachess</h1>
      {"failed" in opening ? (
        <Alert kind="error">
          <p>Teachess no ha podido abrirse en este navegador: {opening.failed}</p>
          <p>Recarga la página. Si sigue igual, actualiza el navegador o prueba con otro.</p>
        </Alert>
      ) : opening.stage === "waiting" ? (
        <p>Teachess ya está abierto en otra pestaña. Ciérrala para usarlo aquí.</p>
      ) : (
        <>
          <Loading label="Preparando el tablero…" />
          <p className="muted small">La primera vez tarda más: se descarga entero en tu dispositivo.</p>
        </>
      )}
    </div>
  );
}
