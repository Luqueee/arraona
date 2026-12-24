import { useId } from "react";

// Seven letters built as warp yarns under Catalan modernist arches, held together by a single weft thread that goes
// over one yarn and under the next. The thread is the crossbar of every A and the waist of every R; the O is an onion.
const THREAD_Y = 62;
const THREAD = 7;
const GAP = 3.5;
const STROKE = 15;

const ARCH = "M0 100V38C0 13 11 0 28 0S56 13 56 38V100";
const R = "M0 100V0H24C43 0 54 12 54 31S43 62 24 62C46 62 56 72 56 92V100";
/** Filled outline: a stroked N would grow mitre spikes past the cap line. */
const N = "M-7.5 100V-7.5H8L58.5 73V-7.5H73.5V100H58L7.5 19.5V100Z";
const ONION = "M33 0C33 21 0 27 0 60C0 85 14 100 33 100S66 85 66 60C66 27 33 21 33 0Z";

const LETTERS = [
  { d: ARCH, x: 0 },
  { d: R, x: 87 },
  { d: R, x: 171 },
  { d: ARCH, x: 256 },
  { d: ONION, x: 340 },
  { d: N, x: 436, solid: true },
  { d: ARCH, x: 534 },
];

/** Yarns the thread crosses, left to right: centre x and half the width hidden or cut at the crossing. */
const YARNS = [0, 56, 87, 171, 256, 312, 340, 406, 436, 479, 502, 534, 590].map((x, i) => ({
  x,
  over: i % 2 === 0,
  half: STROKE / 2 + (x === 479 ? 4 : 0),
}));

function threadPath(): string {
  let d = `M-34 ${THREAD_Y + 9}C-26 ${THREAD_Y + 9} -24 ${THREAD_Y} -14 ${THREAD_Y}`;
  for (const yarn of YARNS) {
    if (yarn.over) continue;
    d += `H${yarn.x - yarn.half - GAP}M${yarn.x + yarn.half + GAP} ${THREAD_Y}`;
  }
  return `${d}H605C621 ${THREAD_Y} 622 ${THREAD_Y - 16} 612 ${THREAD_Y - 16}S605 ${THREAD_Y + 4} 633 ${THREAD_Y - 3}`;
}

const THREAD_PATH = threadPath();

export function Wordmark({ className }: { className?: string }) {
  const mask = useId();
  return (
    <svg className={className} viewBox="-36 -26 672 136" role="img" aria-label="Arraona" fill="none">
      <mask id={mask} maskUnits="userSpaceOnUse" x="-36" y="-26" width="672" height="136">
        <rect x="-36" y="-26" width="672" height="136" fill="#fff" />
        {YARNS.filter((yarn) => yarn.over).map((yarn) => (
          <rect
            key={yarn.x}
            x={yarn.x - yarn.half - 1}
            y={THREAD_Y - THREAD / 2 - GAP}
            width={yarn.half * 2 + 2}
            height={THREAD + GAP * 2}
            fill="#000"
          />
        ))}
      </mask>
      <g mask={`url(#${mask})`} stroke="var(--chalk)" strokeWidth={STROKE}>
        {LETTERS.map(({ d, x, solid }) => (
          <path
            key={x}
            d={d}
            transform={`translate(${x})`}
            fill={solid ? "var(--chalk)" : undefined}
            stroke={solid ? "none" : undefined}
          />
        ))}
        <path
          d="M373 88C360 84 356 73 356 62C356 50 366 42 373 31C380 42 390 50 390 62C390 73 386 84 373 88Z"
          strokeWidth="3.5"
        />
        <path d="M373 4C373 -8 368 -16 359 -21M373 4C373 -10 379 -17 389 -19" strokeWidth="5" strokeLinecap="round" />
      </g>
      <path
        className="wordmark-thread"
        d={THREAD_PATH}
        stroke="var(--weld)"
        strokeWidth={THREAD}
        strokeLinecap="butt"
      />
    </svg>
  );
}
