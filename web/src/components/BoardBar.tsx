import { type ReactNode, useEffect, useState, useSyncExternalStore } from "react";
import { Link } from "react-router-dom";

import type { Shown, View } from "../marks";
import { useTeacher } from "../teacher";
import { BoardViews, useSoundAction } from "./BoardViews";
import { CrownIcon } from "./TeacherIcon";

const PHONE = "(max-width: 640px)";

/** Something else to do with the board: an icon beside it or, on a phone, a line of the menu. */
export type BoardAction = { label: string; title?: string; icon: ReactNode } & (
  | { to: string }
  | { onClick: () => void; pressed?: boolean }
);

interface Props {
  start: () => void;
  back: () => void;
  forward: () => void;
  end: () => void;
  atStart: boolean;
  atEnd: boolean;
  position: string; // "12/40"
  actions: BoardAction[];
  views: {
    shown: Shown | null;
    onChange: (view: View) => void;
    onStep: (at: number) => void;
  } | null; // null: nothing judged to explain
}

/**
 * The buttons under a board that is walked through. On a phone they are a bar of glass at the
 * bottom, in place of the menu: the arrows at its ends and what does not fit behind «⋯».
 */
export function BoardBar({ start, back, forward, end, atStart, atEnd, position, actions, views }: Props) {
  const phone = usePhone();
  const sound = useSoundAction();
  const teacher = useTeacher();
  const arrow = (label: string, sign: string, onClick: () => void, disabled: boolean) => (
    <button type="button" className="icon-button step-button" onClick={onClick} disabled={disabled} aria-label={label}>
      {sign}
    </button>
  );
  const first = arrow("Inicio", "⏮", start, atStart);
  const previous = arrow("Jugada anterior", "◀", back, atStart);
  const next = arrow("Jugada siguiente", "▶", forward, atEnd);
  const last = arrow("Final", "⏭", end, atEnd);

  if (phone) {
    return (
      <div className="board-controls board-bar">
        {first}
        {previous}
        <div className="board-bar-middle">
          {views && <BoardViews {...views} compact />}
          {/* The menu is away: the Teacher's button comes along. */}
          <button
            type="button"
            className="board-bar-teacher"
            aria-label="Abrir el Teacher"
            aria-pressed={teacher.panelOpen}
            onClick={teacher.panelOpen ? teacher.close : teacher.open}
          >
            <CrownIcon />
          </button>
          <MoreActions actions={[...actions, sound]} />
        </div>
        {next}
        {last}
      </div>
    );
  }
  return (
    <div className="board-controls">
      {first}
      {previous}
      <span className="ply-indicator">{position}</span>
      {next}
      {last}
      {actions.map((action) =>
        "to" in action ? (
          <Link
            key={action.label}
            className="icon-button"
            to={action.to}
            aria-label={action.label}
            title={action.title ?? action.label}
          >
            {action.icon}
          </Link>
        ) : (
          <button
            key={action.label}
            type="button"
            className="icon-button"
            aria-pressed={action.pressed}
            aria-label={action.label}
            title={action.title ?? action.label}
            onClick={action.onClick}
          >
            {action.icon}
          </button>
        ),
      )}
      {views && <BoardViews {...views} />}
    </div>
  );
}

export const usePhone = () => useSyncExternalStore(watchPhone, isPhone, () => false);

export function ArrowIcon() {
  return (
    <svg className="arrow-icon" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M3 13 12 4M6 4h6v6" />
    </svg>
  );
}

/** «⋯»: what has no room in the bar of a phone. */
function MoreActions({ actions }: { actions: BoardAction[] }) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    const close = () => setOpen(false);
    // After the press that opened it: any other one, on the menu or off it, closes it.
    const timer = window.setTimeout(() => window.addEventListener("click", close));
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("click", close);
    };
  }, [open]);
  return (
    <>
      <button
        type="button"
        className="icon-button"
        aria-expanded={open}
        aria-label="Más opciones del tablero"
        onClick={() => setOpen(!open)}
      >
        ⋯
      </button>
      {open && (
        <ul className="board-menu">
          {actions.map((action) => (
            <li key={action.label}>
              {"to" in action ? (
                <Link to={action.to}>
                  {action.icon}
                  {action.label}
                </Link>
              ) : (
                <button type="button" aria-pressed={action.pressed} onClick={action.onClick}>
                  {action.icon}
                  {action.label}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

function watchPhone(changed: () => void) {
  const query = window.matchMedia?.(PHONE);
  query?.addEventListener("change", changed);
  return () => query?.removeEventListener("change", changed);
}

const isPhone = () => window.matchMedia?.(PHONE).matches ?? false;
