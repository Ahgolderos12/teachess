import { createContext, type ReactNode, useCallback, useContext, useEffect, useRef, useState } from "react";

import { api, onSignedOut } from "./api";
import { clearCache } from "./cache";
import { Alert, Loading } from "./components/common";
import { SignInPage } from "./pages/SignInPage";
import type { Session } from "./types";

interface AuthContextValue {
  session: Session;
  setSession: (session: Session) => void;
}

const AuthContext = createContext<AuthContextValue>({
  session: { accounts: false, user: null },
  setSession: () => undefined,
});

/** Shows the app, or the sign-in screen first when Teachess is published with accounts. */
export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setKnownSession] = useState<Session | null>(null);
  const person = useRef<string | null | undefined>(undefined);
  const setSession = useCallback((next: Session) => {
    const username = next.user?.username ?? null;
    if (person.current !== username) clearCache();
    person.current = username;
    setKnownSession(next);
  }, []);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    api
      .session()
      .then((next) => {
        setSession(next);
        setError(null);
      })
      .catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)));
  }, [setSession]);

  useEffect(load, [load]);
  // The session can end while the app is open: expired, or the password was changed elsewhere.
  useEffect(() => onSignedOut(load), [load]);

  if (!session) return error ? <Alert kind="error">{error}</Alert> : <Loading />;
  if (session.accounts && !session.user) return <SignInPage onSignIn={setSession} />;
  return (
    // A different person never sees what the previous one had loaded.
    <AuthContext.Provider key={session.user?.username ?? ""} value={{ session, setSession }}>
      {children}
    </AuthContext.Provider>
  );
}

export const useAuth = () => useContext(AuthContext);
