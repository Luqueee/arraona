import type { Step } from "../../game/nav/steps";

/** Everything is drawn within 48 x 48 as seen by the driver, who comes from below. */
const MIDDLE = 24;

const at = (angle: number, length: number, fromX = MIDDLE, fromY = MIDDLE) =>
  `${(fromX - Math.sin(angle) * length).toFixed(1)} ${(fromY - Math.cos(angle) * length).toFixed(1)}`;

/** A head that points along `angle`, with its tip `length` from the start of the arm. */
function head(angle: number, length: number, fromX = MIDDLE, fromY = MIDDLE): string {
  const back = length - 11;
  const x = fromX - Math.sin(angle) * back;
  const y = fromY - Math.cos(angle) * back;
  return `M${at(angle, length, fromX, fromY)}L${at(angle + Math.PI / 2, 8.5, x, y)}L${at(angle - Math.PI / 2, 8.5, x, y)}Z`;
}

/** Real junctions are never quite square; these are the directions that are told apart at a glance. */
const DRAWN: Partial<Record<Step["kind"], number>> = { slight: 45, keep: 28, turn: 90, sharp: 135 };

function Turn({ kind, angle }: Step) {
  const degrees = DRAWN[kind] ?? 0;
  const way = (Math.sign(angle) * degrees * Math.PI) / 180;
  // The stem stands aside, so that the arm has room.
  const x = MIDDLE + Math.sign(angle) * (degrees > 40 ? 9 : degrees > 0 ? 4 : 0);
  const y = degrees === 0 ? 24 : degrees > 100 ? 17 : degrees === 90 ? 19 : 25;
  const reach = degrees === 90 ? 28 : degrees > 100 ? 29 : 22;
  return (
    <>
      {kind === "keep" && <path className="step-other" d={`M${x} 45V31L${at(-way, 21, x, y)}`} />}
      <path className="step-way" d={`M${x} 45V${y + 5}Q${x} ${y} ${at(way, 5, x, y)}L${at(way, reach - 9, x, y)}`} />
      <path className="step-head" d={head(way, reach, x, y)} />
    </>
  );
}

function Roundabout({ angle, exits, exit }: Step) {
  const ring = 9.5;
  return (
    <>
      <circle className="step-other" cx={MIDDLE} cy={MIDDLE} r={ring} />
      {exits.slice(0, -1).map((other) => (
        <path key={other} className="step-other" d={`M${at(other, ring)}L${at(other, 17)}`} />
      ))}
      {/* Round it goes anticlockwise, from the bottom to the exit. */}
      <path
        className="step-way"
        d={`M24 46V${MIDDLE + ring}A${ring} ${ring} 0 ${angle > 0 ? 1 : 0} 0 ${at(angle, ring)}L${at(angle, 14)}`}
      />
      <path className="step-head" d={head(angle, 23.5)} />
      <text x={MIDDLE} y={MIDDLE + 4.6}>
        {exit}
      </text>
    </>
  );
}

/** The next manoeuvre as a sign. */
export function StepArrow({ step }: { step: Step }) {
  const { kind } = step;
  return (
    <svg className="step-arrow" viewBox="0 0 48 48" aria-hidden="true">
      {kind === "roundabout" ? (
        <Roundabout {...step} />
      ) : kind === "uturn" ? (
        <>
          <path className="step-way" d="M34 45V20A9.5 9.5 0 0 0 15 20V29" />
          <path className="step-head" d="M15 41L6.5 29H23.5Z" />
        </>
      ) : kind === "arrive" ? (
        <path
          className="step-head"
          fillRule="evenodd"
          d="M24 45C15 32 10 26 10 18A14 14 0 0 1 38 18C38 26 33 32 24 45ZM24 12.5A5.5 5.5 0 1 0 24 23.5A5.5 5.5 0 1 0 24 12.5Z"
        />
      ) : (
        <Turn {...step} />
      )}
    </svg>
  );
}
