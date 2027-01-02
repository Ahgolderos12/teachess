import { useEffect } from "react";

import { api } from "./api";
import { cached, fetchCached, keepOnly } from "./cache";
import { useAsync } from "./hooks";
import { useStatus } from "./status";
import { useSyncFinished } from "./sync";
import type { PlayerStats } from "./types";

/** Progreso opens with the time class most played. */
export async function mainStats(user: string) {
  const key = sectionKey("stats", user);
  const all = cached<PlayerStats>(key) ?? (await fetchCached(key, () => api.stats(user, "")));
  const main = all.summary.ratings[0]?.time_class;
  return main ? api.stats(user, `time_class=${main}`) : all;
}

/** What each section opens with. They are asked for in advance, so entering one is instant. */
const SECTIONS = {
  games: (user: string) => () => api.games(user || undefined),
  today: (user: string) => () => api.today(user),
  openings: (user: string) => () => api.openings(user),
  stats: (user: string) => () => api.stats(user, ""),
  progress: (user: string) => () => mainStats(user),
  diagnosis: (user: string) => () => api.diagnosis(user),
  lesson: (user: string) => () => api.lesson(user),
  goal: (user: string) => () => api.goal(user),
  memory: (user: string) => () => api.memory(user),
  avatar: (user: string) => () => api.avatar(user),
};
type Section = keyof typeof SECTIONS;
type Data<S extends Section> = Awaited<ReturnType<ReturnType<(typeof SECTIONS)[S]>>>;

export const sectionKey = (section: Section, user: string) => `${section}:${user}`;

export function useSection<S extends Section>(section: S, user: string) {
  const load = SECTIONS[section](user) as () => Promise<Data<S>>;
  return useAsync<Data<S>>(load, [], sectionKey(section, user));
}

/** Loads every section once the app is open, one by one, and again when there are new games. */
export function usePreload() {
  const user = useStatus().status?.users[0];
  const loadAll = async (again: boolean, cancelled = () => false) => {
    if (!user) return;
    void keepOnly(Object.keys(SECTIONS).map((name) => sectionKey(name as Section, name === "games" ? "" : user)));
    for (const [section, load] of Object.entries(SECTIONS)) {
      const who = section === "games" ? "" : user; // Partidas opens with every player
      const key = sectionKey(section as Section, who);
      if (cancelled()) return;
      if (again || cached(key) === null) {
        await fetchCached<unknown>(key, load(who)).catch(() => undefined);
      }
    }
  };
  useEffect(() => {
    let gone = false;
    const timer = window.setTimeout(() => void loadAll(false, () => gone), 300); // first, the open page
    return () => {
      gone = true;
      window.clearTimeout(timer);
    };
  }, [user]);
  useSyncFinished(() => void loadAll(true));
}
