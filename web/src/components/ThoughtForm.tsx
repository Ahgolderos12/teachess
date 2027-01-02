import { type FormEvent, type ReactNode, useState } from "react";

import { api } from "../api";

export const QUICK = ["No vi la respuesta del rival", "Quería atacar", "Iba con prisa", "No me acuerdo"];
const MAX_LENGTH = 500; // as on the server

/** "What were you thinking?": a quick answer, the player's own words, or both. */
export function ThoughtForm({
  gameId,
  ply,
  initial = "",
  label,
  onSaved,
  children,
}: {
  gameId: number;
  ply: number;
  initial?: string;
  label: string;
  onSaved: (text: string) => void;
  children?: ReactNode; // other actions, next to the button
}) {
  const [quick, setQuick] = useState<string | null>(null);
  const [words, setWords] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const text = [quick, words.trim()].filter(Boolean).join(". ");

  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (!text || busy) return;
    setBusy(true);
    setError(null);
    try {
      onSaved((await api.saveThought(gameId, ply, text)).text);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setBusy(false);
    }
  };

  return (
    <form className="thought-form" onSubmit={save}>
      {!initial && (
        <div className="thought-quick">
          {QUICK.map((option) => (
            <button
              key={option}
              type="button"
              className="thought-chip"
              aria-pressed={quick === option}
              onClick={() => setQuick(quick === option ? null : option)}
            >
              {option}
            </button>
          ))}
        </div>
      )}
      <textarea
        value={words}
        onChange={(event) => setWords(event.target.value)}
        placeholder="O cuéntalo con tus palabras"
        aria-label="Lo que me contaste"
        rows={2}
        maxLength={MAX_LENGTH - 40}
      />
      {error && <p className="error-text">{error}</p>}
      <div className="thought-actions">
        <button type="submit" className="button" disabled={!text || busy}>
          {label}
        </button>
        {children}
      </div>
    </form>
  );
}

/** What happened at a move, in one tap. Never asked before solving, and never required. */
export function ThoughtChips({
  gameId,
  ply,
  saved,
  onSaved,
}: {
  gameId: number;
  ply: number;
  saved: string | null;
  onSaved: (text: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const save = async (text: string) => {
    if (busy || text === saved) return;
    setBusy(true);
    setError(null);
    try {
      onSaved((await api.saveThought(gameId, ply, text)).text);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
    setBusy(false);
  };
  return (
    <div className="thought-quick" role="group" aria-label="Qué te pasó en esta jugada">
      {QUICK.map((option) => (
        <button
          key={option}
          type="button"
          className="thought-chip"
          aria-pressed={saved === option}
          onClick={() => void save(option)}
        >
          {option}
        </button>
      ))}
      {error && <p className="error-text">{error}</p>}
    </div>
  );
}
