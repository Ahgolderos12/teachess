import { describe, expect, it } from "vitest";

import { optionOf, options, type Part, THEME } from "./theme";

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrast(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

describe("theme", () => {
  it("starts with the first option, also when the stored one no longer exists", () => {
    expect(optionOf("board", null).id).toBe("green");
    expect(optionOf("board", "gone").id).toBe("green");
    expect(optionOf("board", "wood").id).toBe("wood");
  });

  it("gives every option of a part the same variables", () => {
    for (const part of Object.keys(THEME) as Part[]) {
      const names = Object.keys(options(part)[0]!.vars);
      for (const { id, vars } of options(part)) {
        if (Object.keys(vars).length) expect(Object.keys(vars), `${part} ${id}`).toEqual(names);
      }
    }
  });

  it("keeps every text readable on every background", () => {
    for (const { id, vars } of options("tone")) {
      for (const ground of ["--bg", "--surface", "--surface-2"] as const) {
        for (const text of [vars["--muted"]!, "#17201c", "#155443", "#6e5300", "#9a430a"]) {
          expect(contrast(text, vars[ground]!), `${id} ${ground} ${text}`).toBeGreaterThan(4.5);
        }
      }
    }
  });

  it("keeps the coordinates of every board readable", () => {
    for (const { id, vars } of options("board")) {
      expect(contrast(vars["--board-on-light"]!, vars["--board-light"]!), id).toBeGreaterThan(4.5);
      expect(contrast(vars["--board-on-dark"]!, vars["--board-dark"]!), id).toBeGreaterThan(4.5);
    }
  });
});
