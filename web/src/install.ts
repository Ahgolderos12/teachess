/** Teachess on the home screen of a phone: what each one allows and whether to offer it. */
import { useSyncExternalStore } from "react";

import { IN_BROWSER } from "./local/client";

const DISMISSED_KEY = "teachess.install.dismissed"; // remembered by the browser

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
  asked: boolean; // opened by the player, so on any screen
  installed: boolean; // just now, from this page
}

export type Phone = "ios" | "android";

/** The phones where it can be added. Null inside other apps, whose browsers cannot do it. */
export function phoneOf(userAgent: string, touchPoints: number): Phone | null {
  // An iPad says that it is a Mac, but no Mac has a touch screen.
  const ios = /iPhone|iPad|iPod/.test(userAgent) || (/Macintosh/.test(userAgent) && touchPoints > 1);
  if (ios) return /Safari\//.test(userAgent) ? "ios" : null;
  return /Android/.test(userAgent) && !/; wv\)/.test(userAgent) ? "android" : null;
}

let state: InstallState = { way: null, open: false, asked: false, installed: false };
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
  const open = !readDismissed();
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
    change({ way: "button", open: !readDismissed() });
  });
  window.addEventListener("appinstalled", () => change({ way: null, open: true, asked: true, installed: true }));
}

export function openInstall() {
  change({ open: true, asked: true });
}

export function dismissInstall() {
  change({ open: false, asked: false });
  try {
    localStorage.setItem(DISMISSED_KEY, "1");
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

function readDismissed(): boolean {
  try {
    return localStorage.getItem(DISMISSED_KEY) === "1";
  } catch {
    return false;
  }
}
