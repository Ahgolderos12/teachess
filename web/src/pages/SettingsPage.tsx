import { type ReactNode, useId, useState, useSyncExternalStore } from "react";
import { Link } from "react-router-dom";

import { api } from "../api";
import { useAuth } from "../auth";
import { refreshCached } from "../cache";
import { Alert, Loading } from "../components/common";
import { DataCopy } from "../components/DataCopy";
import { OwnSounds } from "../components/OwnSounds";
import { PlayersForm } from "../components/PlayersForm";
import { ThemeSettings } from "../components/ThemeSettings";
import { formatNumber } from "../format";
import { IN_BROWSER } from "../local/client";
import { type Pref, setPref, usePref } from "../prefs";
import { isMuted, onMutedChange, setMuted } from "../sound";
import { useStatus } from "../status";
import { useSync } from "../sync";
import type { Preferences } from "../types";

const DAILY = [5, 10, 15, 20];

/** Everything the player can choose, in one place. Each change is saved at once. */
export function SettingsPage() {
  const { status, error, reload } = useStatus();
  const { refresh } = useSync();
  const { user: account } = useAuth().session;
  const muted = useSyncExternalStore(onMutedChange, isMuted);
  const [changed, setChanged] = useState<Partial<Preferences>>({}); // shown before the server answers
  const [failed, setFailed] = useState(false);
  if (!status) return error ? null : <Loading />;
  const preferences = { ...status.preferences, ...changed };
  const players = status.default_users;
  const casual = status.games_casual;

  const save = (change: Partial<Preferences>, stale: string) => {
    setChanged((before) => ({ ...before, ...change }));
    setFailed(false);
    api
      .setPreferences(change)
      .then(() => refreshCached(stale))
      .catch(() => {
        setChanged({});
        setFailed(true);
      })
      .finally(reload);
  };

  return (
    <section className="settings">
      <h1>Ajustes</h1>
      {failed && <Alert kind="error">No se ha podido guardar el cambio. Prueba otra vez.</Alert>}

      <div className="settings-columns">
        <div>
          <h2>Aspecto</h2>
          <ThemeSettings />

          <h2>Tablero</h2>
          <div className="card settings-group">
            <Switch label="Sonido de las jugadas" on={!muted} onChange={(on) => setMuted(!on)} />
            {!muted && "audioSession" in navigator && (
              <PrefSwitch name="ignoreSilent" label="Sonar también con el móvil en silencio">
                Mientras suena así, se para la música de otras apps.
              </PrefSwitch>
            )}
            <OwnSounds />
            <PrefSwitch name="celebrate" label="Celebrar las jugadas brillantes">
              Un destello en el tablero y, con el sonido puesto, unas campanillas.
            </PrefSwitch>
            <PrefSwitch name="tactics" label="Dibujar las tácticas">
              Al pasar las jugadas, señala el doble, la clavada o la amenaza que crea cada una.
            </PrefSwitch>
            <PrefSwitch name="bestArrow" label="Señalar siempre la mejor jugada">
              En el análisis, también cuando jugaste bien. En los fallos sale siempre.
            </PrefSwitch>
          </div>
        </div>

        <div>
          <h2>Partidas</h2>
          <div className="card settings-group">
            <Switch
              label="Contar las partidas no evaluadas"
              on={preferences.count_casual}
              onChange={(on) => save({ count_casual: on }, "")}
            >
              Son las amistosas, que no cambian tu ELO. Si no las cuentas, siguen en{" "}
              <Link to="/games">Partidas</Link>, con su etiqueta, pero no entran en Progreso, Aperturas, los
              ejercicios ni el Teacher.{" "}
              {casual > 0 ? `Tienes ${formatNumber(casual, 0)}.` : "Por ahora no hay ninguna."}
            </Switch>
          </div>

          <h2>Ejercicios</h2>
          <div className="card settings-group">
            <label className="setting">
              <span className="setting-text">
                <strong>Ejercicios al día</strong>
                <span className="muted small">Los que te propone el Teacher, contando los repasos.</span>
              </span>
              <select
                value={preferences.daily_exercises}
                onChange={(e) => save({ daily_exercises: Number(e.target.value) }, "today:")}
              >
                {DAILY.map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </select>
            </label>
            <PrefSwitch name="askThought" label="Preguntar qué te pasó">
              Después de resolver cada ejercicio, con un toque. Ayuda al Teacher a conocerte.
            </PrefSwitch>
          </div>

          <h2>Tus usuarios</h2>
          {account ? (
            <p>
              Están en tu <Link to="/account">cuenta</Link>.
            </p>
          ) : (
            <>
              <p className="muted">
                Teachess descarga y analiza todas sus partidas, también las antiguas, sin que tengas que
                pedirlo.
              </p>
              <PlayersForm
                key={`${players.chesscom}-${players.lichess}`}
                players={players}
                button="Guardar"
                onSaved={() => {
                  reload();
                  refresh();
                }}
              />
            </>
          )}
          {IN_BROWSER && <DataCopy />}
        </div>
      </div>
    </section>
  );
}

function Switch({
  label,
  on,
  onChange,
  children,
}: {
  label: string;
  on: boolean;
  onChange: (on: boolean) => void;
  children?: ReactNode;
}) {
  const id = useId();
  return (
    <div className="setting">
      <span className="setting-text">
        <label htmlFor={id}>{label}</label>
        {children && (
          <span id={`${id}-more`} className="muted small">
            {children}
          </span>
        )}
      </span>
      <input
        id={id}
        type="checkbox"
        role="switch"
        className="switch"
        checked={on}
        aria-describedby={children ? `${id}-more` : undefined}
        onChange={(e) => onChange(e.target.checked)}
      />
    </div>
  );
}

function PrefSwitch({ name, label, children }: { name: Pref; label: string; children: ReactNode }) {
  return (
    <Switch label={label} on={usePref(name)} onChange={(on) => setPref(name, on)}>
      {children}
    </Switch>
  );
}
