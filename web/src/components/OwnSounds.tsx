import { StepIcon } from "./StepIcon";
import { type ChangeEvent, useEffect, useState, useSyncExternalStore } from "react";

import {
  type Action,
  ACTIONS,
  matchFiles,
  onOwnSounds,
  type OwnSound,
  ownSounds,
  readOwnSounds,
  removeOwnSounds,
  saveOwnSounds,
} from "../ownSounds";
import { checkSound, tryOut } from "../sound";
import { Alert } from "./common";

const LABELS: Record<Action, string> = {
  move: "Movimiento",
  capture: "Captura",
  castle: "Enroque",
  check: "Jaque",
  promote: "Coronación",
  end: "Final de la partida",
};

/** The player's own files instead of the sounds of Teachess, action by action. */
export function OwnSounds() {
  const own = useSyncExternalStore(onOwnSounds, ownSounds);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  useEffect(() => void readOwnSounds(), []);

  const run = (action: () => Promise<string | null>) => {
    setError(null);
    setNote(null);
    action()
      .then(setNote)
      .catch((err: unknown) =>
        setError(err instanceof SoundError ? err.message : "Este navegador no ha podido guardar el cambio."),
      );
  };

  const loadMany = (files: File[]) =>
    run(async () => {
      const { found, left } = matchFiles(files.map((file) => file.name));
      if (!found.size) {
        throw new SoundError("Ningún archivo tiene un nombre conocido. Elige abajo el de cada acción.");
      }
      const sounds = new Map<Action, OwnSound>();
      for (const [action, index] of found) sounds.set(action, await read(files[index]!));
      await saveOwnSounds(sounds);
      const names = left.map((index) => files[index]!.name);
      return `Cargados: ${sounds.size}.${names.length ? ` Sin usar: ${names.join(", ")}.` : ""}`;
    });

  const loadOne = (action: Action, file: File | undefined) => {
    if (file) run(async () => (await saveOwnSounds(new Map([[action, await read(file)]])), null));
  };

  return (
    <details className="own-sounds">
      <summary>
        Usar tus propios sonidos{own.size > 0 && <span className="muted small"> · {own.size} en uso</span>}
      </summary>
      <p className="muted small">
        Elige varios archivos a la vez: se reparten solos si se llaman move-self, capture, castle, move-check,
        promote y game-end. Solo se guardan en este navegador, no se suben a ningún sitio. Lo que no cambies
        suena como ahora, y las brillantes conservan sus campanillas.
      </p>
      <div className="own-sounds-actions">
        <FileButton label="Cargar archivos" multiple onFiles={loadMany} />
        {own.size > 0 && (
          <button
            type="button"
            className="button button-small button-secondary"
            onClick={() => run(async () => (await removeOwnSounds(ACTIONS), null))}
          >
            Volver a los de Teachess
          </button>
        )}
      </div>
      {error && <Alert kind="error">{error}</Alert>}
      <p role="status" className="small own-sounds-note">
        {note}
      </p>
      <ul>
        {ACTIONS.map((action) => (
          <li key={action}>
            <button
              type="button"
              className="icon-button"
              aria-label={`Escuchar: ${LABELS[action]}`}
              title="Escuchar"
              onClick={() => tryOut(action)}
            >
              <StepIcon to="next" />
            </button>
            <span className="own-sounds-name">
              <strong>{LABELS[action]}</strong>
              <span className="muted small">{own.get(action)?.name ?? "De Teachess"}</span>
            </span>
            {own.has(action) && (
              <button
                type="button"
                className="button button-small button-secondary"
                aria-label={`Quitar tu archivo: ${LABELS[action]}`}
                onClick={() => run(async () => (await removeOwnSounds([action]), null))}
              >
                Quitar
              </button>
            )}
            <FileButton label="Elegir" about={LABELS[action]} onFiles={([file]) => loadOne(action, file)} />
          </li>
        ))}
      </ul>
    </details>
  );
}

class SoundError extends Error {}

async function read(file: File): Promise<OwnSound> {
  const data = await file.arrayBuffer();
  const problem = await checkSound(data);
  if (problem === "unreadable") throw new SoundError(`«${file.name}» no es un sonido que este navegador pueda abrir.`);
  if (problem === "long") throw new SoundError(`«${file.name}» dura más de 10 segundos.`);
  return { name: file.name, data };
}

function FileButton({
  label,
  about,
  multiple,
  onFiles,
}: {
  label: string;
  about?: string;
  multiple?: boolean;
  onFiles: (files: File[]) => void;
}) {
  const pick = (event: ChangeEvent<HTMLInputElement>) => {
    const files = [...(event.target.files ?? [])];
    event.target.value = ""; // the same file can be chosen again
    if (files.length) onFiles(files);
  };
  return (
    <label className="button button-small button-secondary file-button">
      {label}
      {about && <span className="sr-only">: {about}</span>}
      <input type="file" className="sr-only" accept="audio/*,.webm,.ogg,.mp3,.wav" multiple={multiple} onChange={pick} />
    </label>
  );
}
