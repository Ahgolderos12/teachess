import { type FormEvent, type ReactNode, useState } from "react";
import { Navigate } from "react-router-dom";

import { api } from "../api";
import { useAuth } from "../auth";
import { Alert, Loading } from "../components/common";
import { useAsync } from "../hooks";
import { useStatus } from "../status";
import { useSync } from "../sync";
import { PlayerFields } from "./SignInPage";

/** The account of a published Teachess: players, password and, for the owner, invitations. */
export function AccountPage() {
  const { session, setSession } = useAuth();
  const { reload: reloadStatus } = useStatus();
  const { refresh } = useSync();
  const { user } = session;
  if (!user) return <Navigate to="/" replace />;

  return (
    <section className="account">
      <h1>Tu cuenta</h1>
      <p>
        Has entrado como <strong>{user.username}</strong>.{" "}
        <button type="button" className="link-button" onClick={() => api.signOut().then(setSession)}>
          Cerrar sesión
        </button>
      </p>
      <AccountForm
        title="Tus usuarios"
        button="Guardar"
        done="Guardado. Tus partidas nuevas llegarán en unos segundos."
        onSave={async (text) => {
          setSession(await api.setPlayers(text("chesscom"), text("lichess")));
          reloadStatus();
          refresh();
        }}
      >
        <PlayerFields chesscom={user.chesscom} lichess={user.lichess} />
      </AccountForm>
      <AccountForm
        title="Contraseña"
        button="Cambiar contraseña"
        done="Contraseña cambiada. Los demás dispositivos tendrán que volver a entrar."
        onSave={async (text) => setSession(await api.changePassword(text("current"), text("new")))}
      >
        <label className="field">
          Contraseña actual
          <input name="current" type="password" autoComplete="current-password" required maxLength={200} />
        </label>
        <label className="field">
          Contraseña nueva
          <input name="new" type="password" autoComplete="new-password" required minLength={10} maxLength={200} />
        </label>
      </AccountForm>
      {user.owner && <People own={user.username} />}
    </section>
  );
}

function AccountForm({
  title,
  button,
  done,
  onSave,
  children,
}: {
  title: string;
  button: string;
  done: string;
  onSave: (text: (name: string) => string) => Promise<void>;
  children: ReactNode;
}) {
  const [result, setResult] = useState<{ kind: "success" | "error"; text: string } | null>(null);
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    try {
      await onSave((name) => String(data.get(name) ?? ""));
      form.querySelectorAll<HTMLInputElement>("input[type=password]").forEach((i) => (i.value = ""));
      setResult({ kind: "success", text: done });
    } catch (err) {
      setResult({ kind: "error", text: messageOf(err) });
    }
  };
  return (
    <form className="card form" onSubmit={submit}>
      <h2>{title}</h2>
      {children}
      {result && <Alert kind={result.kind}>{result.text}</Alert>}
      <button type="submit" className="button">
        {button}
      </button>
    </form>
  );
}

function People({ own }: { own: string }) {
  const accounts = useAsync(api.accounts, []);
  const [link, setLink] = useState<string | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const run = (action: Promise<unknown>) => {
    setError(null);
    action.catch((err: unknown) => setError(messageOf(err)));
  };
  const remove = (username: string) =>
    run(
      api.deleteAccount(username).then(() => {
        setRemoving(null);
        accounts.reload();
      }),
    );

  return (
    <div className="card form">
      <h2>Personas con cuenta</h2>
      {accounts.error && <Alert kind="error">{accounts.error}</Alert>}
      {error && <Alert kind="error">{error}</Alert>}
      {!accounts.data ? (
        <Loading />
      ) : (
        <ul className="people">
          {accounts.data.map(({ username }) => (
            <li key={username}>
              <strong>{username}</strong>
              {username === own ? (
                <span className="muted">tú</span>
              ) : removing === username ? (
                <span>
                  Se borrarán también sus partidas.{" "}
                  <button type="button" className="link-button" onClick={() => remove(username)}>
                    Borrar
                  </button>{" "}
                  <button type="button" className="link-button" onClick={() => setRemoving(null)}>
                    Cancelar
                  </button>
                </span>
              ) : (
                <button type="button" className="link-button" onClick={() => setRemoving(username)}>
                  Borrar cuenta
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      <button type="button" className="button" onClick={() => run(api.invite().then(setLink))}>
        Invitar a alguien
      </button>
      {link && (
        <label className="field">
          Envía este enlace. Sirve para una persona y caduca en 7 días.
          <input readOnly value={link} onFocus={(e) => e.target.select()} />
        </label>
      )}
    </div>
  );
}

function messageOf(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
