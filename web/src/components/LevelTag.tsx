import type { Level } from "../types";

type Wording = Record<Level, { label: string; meaning: string }>;

const OWN: Wording = {
  visible: {
    label: "Esta podías verla",
    meaning: "Lo que había que ver está al alcance de tu ELO.",
  },
  reach: {
    label: "Difícil, pero a tu alcance",
    meaning: "Lo que había que ver está un poco por encima de tu ELO.",
  },
  hard: {
    label: "Difícil para tu nivel",
    meaning: "Lo que había que ver queda lejos de lo que se suele encontrar con tu ELO.",
  },
};

const RIVAL: Wording = {
  visible: {
    label: "Esta podía verla",
    meaning: "Lo que tu rival tenía que ver está al alcance de su ELO.",
  },
  reach: {
    label: "Difícil, pero a su alcance",
    meaning: "Lo que tu rival tenía que ver está un poco por encima de su ELO.",
  },
  hard: {
    label: "Difícil para su nivel",
    meaning: "Lo que tu rival tenía que ver queda lejos de lo que se suele encontrar con su ELO.",
  },
};

/** Whether a mistake was within reach of who made it. Nothing without a rating. */
export function LevelTag({ level, rival = false }: { level: Level | null | undefined; rival?: boolean }) {
  if (!level) return null;
  const { label, meaning } = (rival ? RIVAL : OWN)[level];
  return (
    <span className={`level-tag level-${level}`} title={meaning}>
      {label}
    </span>
  );
}
