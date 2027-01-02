import { afterEach, describe, expect, it, vi } from "vitest";

/** An iPhone in small: its audio only says what was asked of it. */
async function iPhone() {
  vi.resetModules();
  const gestures = new Map<string, () => void>();
  const contexts: { state: string }[] = [];
  const audioSession = { type: "auto" };
  let shown = () => {};
  class Context {
    state = "suspended";
    constructor() {
      contexts.push(this);
    }
    resume = async () => void (this.state = "running");
    suspend = async () => void (this.state = "suspended");
  }
  vi.stubGlobal("AudioContext", Context);
  vi.stubGlobal("navigator", { audioSession });
  vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {} });
  vi.stubGlobal("window", { addEventListener: (name: string, run: () => void) => gestures.set(name, run) });
  vi.stubGlobal("document", {
    visibilityState: "visible",
    addEventListener: (_: string, run: () => void) => (shown = run),
  });
  vi.stubGlobal("fetch", async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(0) }));
  const sound = await import("./sound");
  sound.prepareSounds();
  return { sound, contexts, audioSession, touch: () => gestures.get("touchend")!(), back: () => shown() };
}

afterEach(() => void vi.unstubAllGlobals());

describe("sound on an iPhone", () => {
  it("starts with a touch, through the silent mode, and again after the background", async () => {
    const phone = await iPhone();
    expect(phone.contexts).toHaveLength(0); // opening a board takes nothing from other apps
    phone.touch();
    expect(phone.audioSession.type).toBe("playback");
    expect(phone.contexts[0]?.state).toBe("running");
    phone.back();
    expect(phone.contexts[0]?.state).toBe("suspended");
    phone.touch();
    expect(phone.contexts[0]?.state).toBe("running");
  });

  it("gives the speaker back when the sound is switched off", async () => {
    const phone = await iPhone();
    phone.touch();
    phone.sound.setMuted(true);
    expect(phone.audioSession.type).toBe("auto");
  });
});
