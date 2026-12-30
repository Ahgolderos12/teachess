import { describe, expect, it, vi } from "vitest";

import { api } from "./api";

describe("the Teacher's API", () => {
  it("saves a thought and forgets a verdict with PUT", async () => {
    const fetcher = vi.fn(async (_path: string, _init?: RequestInit) =>
      Response.json({ text: "Atacar" }),
    );
    vi.stubGlobal("fetch", fetcher);
    expect((await api.saveThought(3, 17, "Atacar")).text).toBe("Atacar");
    await api.judgeSupposition("ana b", "hurries", null);
    expect(fetcher.mock.calls.map(([path, init]) => [path, init?.method, init?.body])).toEqual([
      ["/api/games/3/thoughts/17", "PUT", '{"text":"Atacar"}'],
      ["/api/users/ana%20b/suppositions/hurries", "PUT", '{"agrees":null}'],
    ]);
    vi.unstubAllGlobals();
  });
});
