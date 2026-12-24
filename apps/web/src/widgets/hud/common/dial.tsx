import type { ReactNode, Ref } from "react";

/** The arc opens downwards: it starts at the lower left and ends at the lower right. Degrees, clockwise from the right. */
const FROM = 150;
const SWEEP = 240;
const CENTRE = 100;

function arc(radius: number, from: number, to: number): string {
  const at = (part: number) => {
    const angle = ((FROM + SWEEP * part) * Math.PI) / 180;
    return `${(CENTRE + radius * Math.cos(angle)).toFixed(2)} ${(CENTRE + radius * Math.sin(angle)).toFixed(2)}`;
  };
  return `M${at(from)}A${radius} ${radius} 0 ${(to - from) * SWEEP > 180 ? 1 : 0} 1 ${at(to)}`;
}

const OUTER = arc(91, 0, 1);
const INNER = arc(80, 0, 1);

interface DialProps {
  /** Moved with `fillArc`. */
  outer: Ref<SVGPathElement>;
  inner?: Ref<SVGPathElement>;
  /** Where the outer arc enters its red part, 0 to 1. */
  redFrom?: number;
  children: ReactNode;
}

/** A thin arc around whatever has to be read at a glance, on a soft shade instead of a box. */
export function Dial({ outer, inner, redFrom, children }: DialProps) {
  return (
    <div className="dial">
      <svg viewBox="0 0 200 200" aria-hidden="true">
        <path d={OUTER} className="dial-shade" />
        <path d={OUTER} className="dial-track" />
        {redFrom !== undefined && <path d={arc(91, redFrom, 1)} className="dial-red" />}
        <path d={OUTER} pathLength={1} className="dial-live" ref={outer} />
        {inner && (
          <>
            <path d={INNER} className="dial-shade dial-fine" />
            <path d={INNER} className="dial-track dial-fine" />
            <path d={INNER} pathLength={1} className="dial-live dial-fine" ref={inner} />
          </>
        )}
      </svg>
      {children}
    </div>
  );
}

/** Steps of an arc: finer than a pixel at 4K, so that a steady value paints nothing. */
export const ARC_STEPS = 400;

/** Shows the first `steps` of ARC_STEPS. */
export function fillArc(path: SVGPathElement, steps: number) {
  path.style.strokeDashoffset = String(1 - steps / ARC_STEPS);
}

/** Digits in cells of one width: a number that changes does not move. */
export function Digits({ count, cells }: { count: number; cells: Ref<HTMLSpanElement> }) {
  return (
    <span className="digits" ref={cells}>
      {Array.from({ length: count }, (_, i) => (
        <span key={i} />
      ))}
    </span>
  );
}

/** Writes a whole number to the right, leaving the unused cells empty. */
export function writeDigits(cells: HTMLSpanElement, value: number) {
  let rest = value;
  for (let i = cells.children.length - 1; i >= 0; i--) {
    const text = rest > 0 || i === cells.children.length - 1 ? String(rest % 10) : "";
    const cell = cells.children[i]!;
    if (cell.textContent !== text) cell.textContent = text;
    rest = Math.floor(rest / 10);
  }
}
