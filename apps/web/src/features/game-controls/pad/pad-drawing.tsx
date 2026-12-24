import type { PadButton } from "./pad";
import { FACE_SHAPES } from "./pad-glyph";

/** Middle of each button in the drawing, which is 640 x 400. */
const FACE = { triangle: [492, 118], circle: [530, 156], cross: [492, 194], square: [454, 156] } as const;
const ARMS = {
  up: "M136 108H160V136L148 148L136 136Z",
  right: "M196 144V168H168L156 156L168 144Z",
  down: "M136 204H160V176L148 164L136 176Z",
  left: "M100 144V168H128L140 156L128 144Z",
} as const;
/** Travel of the sticks in the drawing. */
export const STICK_TRAVEL = 16;
export const TRIGGER_HEIGHT = 34;

/** A pad from the front, of no make in particular. Parts carry `data-part` for whoever lights them. */
export function PadDrawing() {
  const part = (button: PadButton) => ({ className: "pad-part", "data-part": button });
  return (
    <svg className="pad-drawing" viewBox="0 0 640 400" role="img" aria-label="Dibujo de un mando">
      {(["l", "r"] as const).map((side) => {
        const x = side === "l" ? 106 : 450;
        return (
          <g key={side}>
            <rect className="pad-part" x={x} y="6" width="84" height={TRIGGER_HEIGHT} rx="12" />
            <rect className="pad-travel" data-travel={`${side}2`} x={x} y="6" width="84" height="0" rx="12" />
            <text x={x + 42} y="29">
              {side.toUpperCase()}2
            </text>
            <rect {...part(`${side}1`)} x={x} y="46" width="84" height="20" rx="8" />
            <text x={x + 42} y="61.5">
              {side.toUpperCase()}1
            </text>
          </g>
        );
      })}
      <path
        className="pad-body"
        d="M150 72H490C548 72 576 104 590 168L618 312C626 356 604 384 574 384C548 384 534 368 520 340L496 292C488 276 478 270 460 270H180C162 270 152 276 144 292L120 340C106 368 92 384 66 384C36 384 14 356 22 312L50 168C64 104 92 72 150 72Z"
      />
      <rect {...part("touchpad")} x="222" y="84" width="196" height="98" rx="10" />
      <rect {...part("share")} x="200" y="88" width="11" height="26" rx="5.5" />
      <rect {...part("options")} x="429" y="88" width="11" height="26" rx="5.5" />
      <circle {...part("ps")} cx="320" cy="226" r="11" />
      {(Object.keys(ARMS) as (keyof typeof ARMS)[]).map((arm) => (
        <path key={arm} {...part(arm)} d={ARMS[arm]} />
      ))}
      {(Object.keys(FACE) as (keyof typeof FACE)[]).map((button) => {
        const [x, y] = FACE[button];
        return (
          <g key={button}>
            <circle {...part(button)} cx={x} cy={y} r="19" />
            <path
              className="pad-mark"
              d={FACE_SHAPES[button]}
              transform={`translate(${x - 14.4} ${y - 14.4}) scale(1.2)`}
            />
          </g>
        );
      })}
      {(["l", "r"] as const).map((side) => {
        const x = side === "l" ? 236 : 404;
        return (
          <g key={side}>
            <circle cx={x} cy="246" r="40" fill="var(--ink)" />
            <g data-stick={side}>
              <circle {...part(`${side}3`)} cx={x} cy="246" r="24" />
              <text x={x} y="251.5">
                {side.toUpperCase()}
              </text>
            </g>
          </g>
        );
      })}
    </svg>
  );
}
