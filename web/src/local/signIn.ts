/**
 * Connecting the free AI without a server: the player leaves for OpenRouter and comes back to
 * this page with a code. The page closes meanwhile, so it keeps the secret of the request.
 */
import { api } from "../api";

const SECRET = "teachess.signIn";

export async function leaveToSignIn(): Promise<void> {
  const home = window.location.origin + import.meta.env.BASE_URL;
  const { url, verifier } = await api.connectTeacher(home);
  sessionStorage.setItem(SECRET, verifier ?? "");
  window.location.assign(url);
}

/** Null if the player is not coming back from OpenRouter; else, whether it worked. */
export async function comeBack(): Promise<boolean | null> {
  const code = new URLSearchParams(window.location.search).get("code");
  const verifier = sessionStorage.getItem(SECRET);
  sessionStorage.removeItem(SECRET);
  if (!code) return null;
  window.history.replaceState(null, "", window.location.pathname);
  if (!verifier) return false;
  try {
    await api.finishTeacherConnection(code, verifier);
    return true;
  } catch {
    return false;
  }
}
