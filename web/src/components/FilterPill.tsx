import { type ReactNode, useEffect, useRef, useState } from "react";

import type { FilterOption } from "../gameFilters";

const GAP = 6;

/**
 * A filter as one button: closed it says its name or what is chosen; open, its options with how
 * many games each would leave. Beside the button on a computer, from the bottom on a phone.
 */
export function FilterPill({
  name,
  chosen,
  value,
  options,
  onChange,
  children,
}: {
  name: string;
  chosen: string; // what is chosen, in words; empty if nothing is
  value: string;
  options: FilterOption[];
  onChange: (value: string) => void;
  children?: ReactNode; // another way to choose, under the options
}) {
  const [open, setOpen] = useState(false);
  const pill = useRef<HTMLSpanElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const menu = dialog.current;
    if (!open || !menu || !pill.current) return;
    const { left, bottom } = pill.current.getBoundingClientRect();
    menu.style.setProperty("--top", `${bottom + GAP}px`);
    menu.style.setProperty("--left", `${left}px`);
    menu.showModal();
    const over = menu.getBoundingClientRect().right - (document.documentElement.clientWidth - 12);
    if (over > 0) menu.style.setProperty("--left", `${Math.max(12, left - over)}px`);
    const close = () => menu.close();
    window.addEventListener("scroll", close, { passive: true });
    window.addEventListener("resize", close);
    return () => {
      window.removeEventListener("scroll", close);
      window.removeEventListener("resize", close);
    };
  }, [open]);

  if (options.length === 0 && !chosen) return null;
  const choose = (next: string) => {
    onChange(next);
    dialog.current?.close();
  };
  return (
    <span className={chosen ? "filter-pill filter-pill-on" : "filter-pill"} ref={pill}>
      <button
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={chosen ? `${name}: ${chosen}` : name}
        onClick={() => setOpen(true)}
      >
        {chosen || name}
        {!chosen && (
          <svg viewBox="0 0 12 8" aria-hidden="true">
            <path d="M1.5 1.5L6 6l4.5-4.5" />
          </svg>
        )}
      </button>
      {chosen && (
        <button type="button" className="filter-clear" aria-label={`Quitar ${name}: ${chosen}`} onClick={() => onChange("")}>
          <svg viewBox="0 0 12 12" aria-hidden="true">
            <path d="M2 2l8 8M10 2l-8 8" />
          </svg>
        </button>
      )}
      {open && (
        <dialog
          ref={dialog}
          className="filter-menu"
          aria-label={name}
          onClose={() => setOpen(false)}
          onClick={(e) => e.target === e.currentTarget && e.currentTarget.close()}
        >
          <div className="filter-menu-body">
            <h2>{name}</h2>
            {options.map((o) => (
              <button
                key={o.value}
                type="button"
                className="filter-option"
                aria-pressed={o.value === value}
                onClick={() => choose(o.value === value ? "" : o.value)}
              >
                <span>
                  {o.label}
                  {o.hint && <small>{o.hint}</small>}
                </span>
                <span className="filter-count">{o.count}</span>
              </button>
            ))}
            {children}
          </div>
        </dialog>
      )}
    </span>
  );
}

/** Two dates, for what the periods do not cover. `value` as in `GameFilters.when`. */
export function DateRange({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const [from = "", to = ""] = value.includes("_") ? value.split("_") : [];
  const change = (first: string, last: string) => onChange(first || last ? `${first}_${last}` : "");
  return (
    <div className="filter-dates">
      <label>
        Desde
        <input type="date" value={from} max={to || undefined} onChange={(e) => change(e.target.value, to)} />
      </label>
      <label>
        Hasta
        <input type="date" value={to} min={from || undefined} onChange={(e) => change(from, e.target.value)} />
      </label>
    </div>
  );
}
