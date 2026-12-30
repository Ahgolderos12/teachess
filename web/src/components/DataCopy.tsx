import { type ChangeEvent, useState } from "react";

import { downloadCopy, restoreCopy } from "../local/client";
import { Alert } from "./common";

/** The browser is the only place where the games are: a way to take them out and back in. */
export function DataCopy() {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const run = (action: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    action()
      .catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)))
      .finally(() => setBusy(false));
  };

  const save = () =>
    run(async () => {
      const link = document.createElement("a");
      link.href = URL.createObjectURL(await downloadCopy());
      link.download = `teachess-${new Date().toISOString().slice(0, 10)}.sqlite`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
    });

  const restore = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file || !window.confirm("Se sustituirá todo lo que hay ahora en este navegador. ¿Seguir?")) return;
    run(async () => {
      await restoreCopy(file);
      window.location.reload();
    });
  };

  return (
    <>
      <h2>Tus datos</h2>
      <p className="muted">
        Tus partidas y lo que cuentas al Teacher solo están en este navegador. Si borras sus datos
        se pierden, y en otro dispositivo no aparecen. Guarda una copia para conservarlos o
        llevártelos.
      </p>
      <div className="card form">
        <button type="button" className="button" onClick={save} disabled={busy}>
          Guardar una copia
        </button>
        <label className="field">
          Recuperar una copia
          <input type="file" accept=".sqlite" onChange={restore} disabled={busy} />
        </label>
        {error && <Alert kind="error">{error}</Alert>}
      </div>
    </>
  );
}
