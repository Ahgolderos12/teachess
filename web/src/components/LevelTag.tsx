import type { Level } from "../types";

const LEVELS: Record<Level, { label: string; meaning: string }> = {
  visible: {
    label: "Esta podías verla",
    meaning: "Lo que había que ver está al alcance de tu ELO.",
  },
  hard: {
    label: "Difícil para tu nivel",
    meaning: "Lo que había que ver queda lejos de lo que se suele encontrar con tu ELO.",
  },
};

/** Says whether a mistake was within the player's reach. Nothing when it is in between. */
export function LevelTag({ level }: { level: Level | null | undefined }) {
  if (!level) return null;
  const { label, meaning } = LEVELS[level];
  return (
    <span className={`level-tag level-${level}`} title={meaning}>
      {label}
    </span>
  );
}
