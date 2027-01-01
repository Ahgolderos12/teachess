import { describe, expect, it } from "vitest";

import { feedbackMessage, issueLink, screenName, whatsappLink } from "./feedback";

describe("feedback", () => {
  it("names the screen without saying which game it is", () => {
    expect(screenName("/games/12")).toBe("Análisis de una partida");
    expect(screenName("/games/12/practice")).toBe("Practicar una partida");
    expect(screenName("/stats/ana")).toBe("Progreso");
    expect(screenName("/nowhere")).toBeNull();
  });

  it("adds the version and the screen to the words", () => {
    expect(feedbackMessage("  Me gusta ", "/", "0.1.0")).toBe("Me gusta\n\n(Teachess 0.1.0 · pantalla: Hoy)");
    expect(feedbackMessage("Hola", "/nowhere")).toBe("Hola\n\n(Teachess)");
  });

  it("escapes the message in the links", () => {
    const message = "¿Y si & cuándo?\n#1";
    expect(new URL(whatsappLink(message)).searchParams.get("text")).toBe(message);
    expect(new URL(issueLink(message)).searchParams.get("body")).toBe(message);
  });
});
