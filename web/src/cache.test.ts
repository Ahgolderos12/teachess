import { beforeEach, expect, it } from "vitest";

import { cached, clearCache, fetchCached, refreshCached, stillGood } from "./cache";

beforeEach(clearCache);

it("remembers the last answer", async () => {
  expect(cached("a")).toBeNull();
  await fetchCached("a", () => Promise.resolve(1));
  expect(cached("a")).toBe(1);
});

it("ignores an answer that arrives after a newer one", async () => {
  let slow = (_: number) => {};
  const first = fetchCached("a", () => new Promise<number>((resolve) => (slow = resolve)));
  await fetchCached("a", () => Promise.resolve(2));
  slow(1);
  await first;
  expect(cached("a")).toBe(2);
});

it("keeps what it had when asking fails", async () => {
  await fetchCached("a", () => Promise.resolve(1));
  await expect(fetchCached("a", () => Promise.reject(new Error("no")))).rejects.toThrow("no");
  expect(cached("a")).toBe(1);
});

it("never shows an answer that was dropped, and asks for it again", async () => {
  let answer = 1;
  await fetchCached("a", () => Promise.resolve(answer));
  answer = 2;
  refreshCached("a");
  expect(cached("a")).toBeNull();
  await Promise.resolve();
  await Promise.resolve();
  expect(cached("a")).toBe(2);
});

it("keeps nothing of the previous person, not even what was on its way", async () => {
  let slow = (_: number) => {};
  const pending = fetchCached("a", () => new Promise<number>((resolve) => (slow = resolve)));
  clearCache();
  slow(1);
  await pending;
  expect(cached("a")).toBeNull();
});

it("shows what was kept only if this version made it, and the exercises only on their day", () => {
  const build = new URL("./cache.ts", import.meta.url).href;
  const now = new Date().toDateString();
  expect(stillGood(["stats:a", { value: 1, build, day: "Mon Jan 01 2001" }])).toBe(true);
  expect(stillGood(["stats:a", { value: 1, build: "other", day: now }])).toBe(false);
  expect(stillGood(["today:a", { value: 1, build, day: now }])).toBe(true);
  expect(stillGood(["today:a", { value: 1, build, day: "Mon Jan 01 2001" }])).toBe(false);
});
