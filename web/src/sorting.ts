export type Direction = "asc" | "desc";
export type Value = string | number | null | undefined;

/** Rows in the given order; those without the figure always go last, in either direction. */
export function sortRows<T>(rows: T[], value: (row: T) => Value, direction: Direction): T[] {
  const sign = direction === "asc" ? 1 : -1;
  return [...rows].sort((a, b) => {
    const [x, y] = [value(a), value(b)];
    const [noX, noY] = [x == null || x === "", y == null || y === ""];
    if (noX || noY) return Number(noX) - Number(noY);
    if (typeof x === "number" && typeof y === "number") return sign * (x - y);
    return sign * String(x).localeCompare(String(y), "es", { sensitivity: "base", numeric: true });
  });
}
