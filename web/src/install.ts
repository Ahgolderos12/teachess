/** Teachess on the home screen of a phone: what each one allows and whether to offer it. */
import { useSyncExternalStore } from "react";

import { IN_BROWSER } from "./local/client";

const DISMISSED_KEY = "teachess.install.dismissed"; // when, remembered by the browser
const ASK_AGAIN_MS = 7 * 24 * 60 * 60 * 1000;

/** Chrome's own question. TypeScript does not know it: it is not a standard. */
interface InstallPrompt extends Event {
  prompt(): Promise<unknown>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

/** `share` and `menu`: the player does it by hand. `button`: the browser asks. */
export type InstallWay = "share" | "menu" | "button";

export interface InstallState {
  way: InstallWay | null; // null: nothing to offer on this device
  open: boolean;
  installed: boolean; // just now, from this page
  hasGames: boolean | null; // null while Teachess is still opening
}

export type Phone = "ios" | "android";

/** The phones where it can be added. Null inside other apps, whose browsers cannot do it. */
export function phoneOf(userAgent: string, touchPoints: number): Phone | null {
  // An iPad says that it is a Mac, but no Mac has a touch screen.
  const ios = /iPhone|iPad|iPod/.test(userAgent) || (/Macintosh/.test(userAgent) && touchPoints > 1);
  if (ios) return /Safari\//.test(userAgent) ? "ios" : null;
  return /Android/.test(userAgent) && !/; wv\)/.test(userAgent) ? "android" : null;
}

let state: InstallState = { way: null, open: false, installed: false, hasGames: null };
let question: InstallPrompt | null = null;
const listeners = new Set<() => void>();

function change(next: Partial<InstallState>) {
  state = { ...state, ...next };
  listeners.forEach((listener) => listener());
}

/** Once, before anything is drawn: the browser may be ready to ask from the start. */
export function watchInstall() {
  const phone = phoneOf(navigator.userAgent, navigator.maxTouchPoints);
  const inApp =
    window.matchMedia("(display-mode: standalone)").matches ||
    (navigator as { standalone?: boolean }).standalone === true;
  if (!IN_BROWSER || !phone || inApp) return;
  const open = !dismissedLately();
  if (phone === "ios") return change({ way: "share", open });

  // Only on Android. An iPhone older than iOS 26 would keep the games of the icon apart from
  // those of Safari because of it; without it the icon opens Safari itself.
  const link = document.createElement("link");
  link.rel = "manifest";
  link.href = `${import.meta.env.BASE_URL}teachess.webmanifest`;
  document.head.append(link);
  // Chrome and its relatives say when it can be installed; until then, or if it already is, silence.
  if (!("onbeforeinstallprompt" in window)) return change({ way: "menu", open });
  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    question = event as InstallPrompt;
    change({ way: "button", open: !dismissedLately() });
  });
  window.addEventListener("appinstalled", () => change({ way: null, open: true, installed: true }));
}

export function openInstall() {
  change({ open: true });
}

/** The pop-up is there before Teachess is, and only then it is known. */
export function tellGames(hasGames: boolean) {
  if (hasGames !== state.hasGames) change({ hasGames });
}

export function dismissInstall() {
  change({ open: false });
  try {
    localStorage.setItem(DISMISSED_KEY, String(Date.now()));
  } catch {
    // Private windows may refuse storage: the choice lasts until the page is closed.
  }
}

export async function install() {
  const asked = question;
  question = null; // each one can only be used once; Chrome sends another if they say no
  if (!asked) return;
  await asked.prompt();
  const { outcome } = await asked.userChoice;
  if (state.installed) return;
  change({ way: null });
  if (outcome === "dismissed") dismissInstall();
  else change({ open: false }); // until `appinstalled`
}

export function useInstall(): InstallState {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    () => state,
  );
}

function dismissedLately(): boolean {
  try {
    return Date.now() - Number(localStorage.getItem(DISMISSED_KEY)) < ASK_AGAIN_MS;
  } catch {
    return false;
  }
}
