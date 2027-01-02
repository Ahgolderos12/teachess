import { useState } from "react";
import { Link } from "react-router-dom";

import { formatNumber, TIME_CLASS_LABELS } from "../format";
import { useSeen } from "../motion";
import { skillScale, weakestSkill } from "../skills";
import type { Skill, SkillKey, SkillRatings } from "../types";
import { SkillIcon } from "./SkillIcon";

const AREAS: Record<SkillKey, { name: string; what: string; percent?: true; to: string; link: string }> = {
  openings: {
    name: "Aperturas",
    what: "Errores en la apertura, por partida",
    to: "/openings",
    link: "Ver tus aperturas",
  },
  blunders: { name: "Errores graves", what: "Errores graves por partida", to: "/today", link: "Practicar tus errores" },
  tactics: {
    name: "Tácticas",
    what: "Veces que se aprovecha un error grave del otro",
    percent: true,
    to: "/today",
    link: "Practicar tus errores",
  },
  conversion: {
    name: "Conversión",
    what: "Partidas con ventaja decisiva que se acabaron ganando",
    percent: true,
    to: "/stats",
    link: "Ver tu progreso",
  },
  clock: {
    name: "Reloj",
    what: "Errores graves por prisas o sin tiempo y derrotas por tiempo, por partida",
    to: "/stats",
    link: "Ver tu progreso",
  },
};

/** Each area of the game as a rating, next to the player's own. */
export function SkillsCard({ skills }: { skills: SkillRatings }) {
  const [chosen, setChosen] = useState<SkillKey | null>(null);
  const seen = useSeen();
  const { areas, rating, games, time_class } = skills;
  const scale = skillScale(areas, rating);
  const shown = areas.find((a) => a.key === chosen) ?? weakestSkill(areas) ?? areas[0]!;
  return (
    <section className="home-card skills" {...seen}>
      <header>
        <h2>Tu ELO por áreas</h2>
        <span className="muted">
          {TIME_CLASS_LABELS[time_class] ?? time_class}, últimas {games} partidas
        </span>
      </header>
      <p className="skills-line-key">
        La línea es tu ELO: <strong>{rating}</strong>
      </p>
      <div className="skills-body">
        <div className="skills-chart">
          <p className="skills-own" style={{ bottom: `calc(var(--under-bars) + var(--bar-height) * ${scale(rating)})` }}>
            <span>Tu ELO</span>
            <strong>{rating}</strong>
          </p>
          <div className="skills-bars" role="group" aria-label="Áreas">
            {areas.map((area) => (
              <button key={area.key} type="button" aria-pressed={area === shown} onClick={() => setChosen(area.key)}>
                <strong>{area.rating ?? "—"}</strong>
                <span className="skill-bar" aria-hidden="true">
                  {area.rating !== null && <span style={{ height: `${scale(area.rating) * 100}%` }} />}
                </span>
                <SkillIcon name={area.key} />
                <span className="skill-name">{AREAS[area.key].name}</span>
              </button>
            ))}
          </div>
        </div>
        <Detail skill={shown} own={rating} />
      </div>
    </section>
  );
}

function Detail({ skill, own }: { skill: Skill; own: number }) {
  const { name, what, percent, to, link } = AREAS[skill.key];
  const figure = (value: number | null) => (percent ? `${formatNumber(value, 0)} %` : formatNumber(value));
  const gap = skill.rating === null ? 0 : skill.rating - own;
  return (
    <div className="skill-detail" aria-live="polite">
      <h3>{name}</h3>
      {skill.rating === null ? (
        <p>Aún no hay datos suficientes de esta área.</p>
      ) : (
        <>
          <p>
            {Math.abs(gap) < 25 ? (
              "Estás a la altura de tu ELO."
            ) : (
              <>
                Juegas como un <strong>{skill.rating}</strong>: {Math.abs(gap)} puntos por {gap > 0 ? "encima" : "debajo"} de
                tu ELO.
              </>
            )}
          </p>
          <dl>
            <div>
              <dt>Tú</dt>
              <dd>{figure(skill.you)}</dd>
            </div>
            <div>
              <dt>Tus rivales</dt>
              <dd>{figure(skill.rivals)}</dd>
            </div>
          </dl>
          <p className="muted small">{what}.</p>
        </>
      )}
      <Link to={to}>{link}</Link>
    </div>
  );
}
