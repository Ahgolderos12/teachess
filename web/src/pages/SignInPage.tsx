import { type FormEvent, useState } from "react";
import { useNavigate } from "react-router-dom";

import { api } from "../api";
import { Alert } from "../components/common";
import type { Session } from "../types";

const MIN_PASSWORD = 10;

/** Sign in, or create the account when arriving from an invitation link (/invitation#token). */
export function SignInPage({ onSignIn }: { onSignIn: (session: Session) => void }) {
  const navigate = useNavigate();
  const [invitation] = useState(() =>
    window.location.pathname === "/invitation" ? window.location.hash.slice(1) : "",
  );
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const text = (name: string) => String(form.get(name) ?? "");
    setSending(true);
    setError(null);
    try {
      const session = invitation
        ? await api.signUp({
            invitation,
            username: text("username"),
            password: text("password"),
            chesscom: text("chesscom"),
            lichess: text("lichess"),
          })
        : await api.signIn(text("username"), text("password"));
      if (window.location.pathname === "/invitation") navigate("/", { replace: true });
      onSignIn(session);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setSending(false);
    }
  };

  return (
    <main className="sign-in">
      <form className="card form" onSubmit={submit}>
        <h1>{invitation ? "Crea tu cuenta" : "Entra en Teachess"}</h1>
        {invitation && (
          <p className="muted">
            Teachess analiza tus partidas y te enseña con tus propios errores. Las demás cuentas
            no ven tus partidas.
          </p>
        )}
        {error && <Alert kind="error">{error}</Alert>}
        <label className="field">
          Usuario
          <input name="username" autoComplete="username" autoCapitalize="none" required maxLength={30} autoFocus />
        </label>
        <label className="field">
          Contraseña
          <input
            name="password"
            type="password"
            autoComplete={invitation ? "new-password" : "current-password"}
            required
            minLength={invitation ? MIN_PASSWORD : undefined}
            maxLength={200}
          />
          {invitation && <span className="muted small">Al menos {MIN_PASSWORD} caracteres.</span>}
        </label>
        {invitation && <PlayerFields />}
        <button type="submit" className="button" disabled={sending}>
          {invitation ? "Crear cuenta" : "Entrar"}
        </button>
      </form>
    </main>
  );
}

/** Whose games are imported. */
export function PlayerFields({
  chesscom = "",
  lichess = "",
}: {
  chesscom?: string | null;
  lichess?: string | null;
}) {
  return (
    <>
      <label className="field">
        Tu usuario de Chess.com (opcional)
        <input name="chesscom" defaultValue={chesscom ?? ""} autoComplete="off" autoCapitalize="none" maxLength={30} />
      </label>
      <label className="field">
        Tu usuario de Lichess (opcional)
        <input name="lichess" defaultValue={lichess ?? ""} autoComplete="off" autoCapitalize="none" maxLength={30} />
      </label>
    </>
  );
}
