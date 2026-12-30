import { useCallback, useEffect, useRef, useState } from "react";

import { api } from "../api";
import type { UpdateStatus } from "../types";
import { Alert } from "./common";

const CHECK_MS = 60 * 60 * 1000;
const FOLLOW_MS = 1000;
const TOO_LONG_MS = 3 * 60 * 1000;

/** Says that there is a new version of the installed program, and installs it. */
export function UpdateNotice() {
  const [update, setUpdate] = useState<UpdateStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [stuck, setStuck] = useState(false);
  const version = useRef<string | null>(null); // the one this page came from
  const busy = update !== null && update.state !== "idle";

  const check = useCallback(async () => {
    try {
      const next = await api.updateStatus();
      version.current ??= next.current;
      if (next.current !== version.current) window.location.reload();
      else setUpdate(next);
    } catch {
      // While it installs, Teachess is closed: keep asking until it is back.
    }
  }, []);

  useEffect(() => {
    void check();
    const timer = window.setInterval(() => void check(), busy ? FOLLOW_MS : CHECK_MS);
    return () => window.clearInterval(timer);
  }, [busy, check]);

  const installing = update?.state === "installing";
  useEffect(() => {
    setStuck(false);
    if (!installing) return;
    const timer = window.setTimeout(() => setStuck(true), TOO_LONG_MS);
    return () => window.clearTimeout(timer);
  }, [installing]);

  const start = () => {
    setError(null);
    api.update().then(setUpdate, (reason: Error) => setError(reason.message));
  };

  if (!update?.latest) return null;
  if (stuck) {
    return (
      <Alert kind="warning">
        La actualización está tardando más de lo normal. Abre Teachess con su icono del escritorio.
      </Alert>
    );
  }
  return (
    <Alert>
      <div className="update-notice">
        <span>
          {installing
            ? "Instalando la versión nueva. Teachess se cierra y vuelve a abrirse solo…"
            : busy
              ? `Descargando la versión nueva: ${update.percent} %`
              : `Hay una versión nueva de Teachess (${update.latest}). Tus partidas se conservan.`}
        </span>
        {!busy && (
          <button type="button" className="button button-small" onClick={start}>
            Actualizar
          </button>
        )}
      </div>
      {(error ?? update.error) && <p className="error-text">{error ?? update.error}</p>}
    </Alert>
  );
}
