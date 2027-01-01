import { type ReactNode, useState } from "react";

import { type Direction, sortRows, type Value } from "../sorting";

export interface Column<T> {
  label: string;
  icon?: ReactNode; // shown instead of the label, if it is enough on its own
  title?: string;
  value: (row: T) => Value; // what it is sorted by
  cell?: (row: T) => ReactNode; // what it shows, if not the value
  first?: Direction; // order of the first click; figures start from the highest
  className?: string;
}

/** A table that sorts by any column: click its heading, and again to turn the order round. */
export function SortableTable<T>({
  columns,
  rows,
  rowKey,
  rowProps,
  limit,
}: {
  columns: Column<T>[];
  rows: T[];
  rowKey: (row: T) => string | number;
  rowProps?: (row: T) => React.HTMLAttributes<HTMLTableRowElement>;
  limit?: number; // rows shown, after sorting
}) {
  const [sort, setSort] = useState<{ index: number; direction: Direction } | null>(null);
  const ordered = sort ? sortRows(rows, columns[sort.index]!.value, sort.direction) : rows;
  const click = (index: number) => {
    const first = columns[index]!.first ?? "desc";
    const turned = first === "desc" ? "asc" : "desc";
    setSort({ index, direction: sort?.index === index && sort.direction === first ? turned : first });
  };
  return (
    <div className="table-wrap">
      <table className="table">
        <thead>
          <tr>
            {columns.map((column, index) => {
              const direction = sort?.index === index ? sort.direction : null;
              return (
                <th
                  key={column.label}
                  title={column.title}
                  aria-sort={direction ? (direction === "asc" ? "ascending" : "descending") : undefined}
                >
                  <button type="button" className="sort-button" onClick={() => click(index)}>
                    {column.icon ?? column.label}
                    <svg viewBox="0 0 10 14" width="8" height="12" aria-hidden="true">
                      <path className={direction === "asc" ? "sort-on" : ""} d="M5 0 9.5 5.5h-9z" />
                      <path className={direction === "desc" ? "sort-on" : ""} d="M5 14 .5 8.5h9z" />
                    </svg>
                  </button>
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {ordered.slice(0, limit).map((row) => (
            <tr key={rowKey(row)} {...rowProps?.(row)}>
              {columns.map((column) => (
                <td key={column.label} className={column.className}>
                  {column.cell ? column.cell(row) : column.value(row)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
