import { type FormEvent, useState } from "react";

import { api } from "../api";
import { PlayerFields } from "../pages/SignInPage";
import type { Status } from "../types";
import { Alert } from "./common";

/** Whose games Teachess downloads by itself, when it has no accounts. */
export function PlayersForm({
  players,
  button,
  onSaved,
}: {
  players: Status["default_users"] | undefined;
  button: string;
  onSaved: () => void;
}) {
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    setSaving(true);
    setError(null);
    api
      .setLocalPlayers(String(data.get("chesscom") ?? ""), String(data.get("lichess") ?? ""))
      .then(onSaved)
      .catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)))
      .finally(() => setSaving(false));
  };
  return (
    <form className="card form" onSubmit={submit}>
      <PlayerFields chesscom={players?.chesscom} lichess={players?.lichess} />
      {error && <Alert kind="error">{error}</Alert>}
      <button type="submit" className="button" disabled={saving}>
        {button}
      </button>
    </form>
  );
}
