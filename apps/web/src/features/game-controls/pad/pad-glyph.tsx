import type { ReactNode } from "react";
import { type PadButton, usePad } from "./pad";
import "./pad.css";

export type PadKey = PadButton | "leftStick" | "rightStick" | "cursor";

/** As they are called aloud, and what other makers print on the button in that place. */
const NAMES: Record<PadKey, { name: string; letters: string }> = {
  cross: { name: "Cruz", letters: "A" },
  circle: { name: "Círculo", letters: "B" },
  square: { name: "Cuadrado", letters: "X" },
  triangle: { name: "Triángulo", letters: "Y" },
  l1: { name: "L1", letters: "LB" },
  r1: { name: "R1", letters: "RB" },
  l2: { name: "L2", letters: "LT" },
  r2: { name: "R2", letters: "RT" },
  share: { name: "SHARE", letters: "Vista" },
  options: { name: "OPTIONS", letters: "Menú" },
  l3: { name: "L3", letters: "L" },
  r3: { name: "R3", letters: "R" },
  up: { name: "Cruceta arriba", letters: "" },
  down: { name: "Cruceta abajo", letters: "" },
  left: { name: "Cruceta izquierda", letters: "" },
  right: { name: "Cruceta derecha", letters: "" },
  ps: { name: "PS", letters: "" },
  touchpad: { name: "Panel táctil", letters: "" },
  leftStick: { name: "Stick izquierdo", letters: "" },
  rightStick: { name: "Stick derecho", letters: "" },
  cursor: { name: "Cruceta", letters: "" },
};

/** Within 24 x 24, around the middle. */
export const FACE_SHAPES = {
  cross: "M8 8L16 16M16 8L8 16",
  circle: "M12 7.2A4.8 4.8 0 1 1 12 16.8A4.8 4.8 0 1 1 12 7.2Z",
  square: "M8 8H16V16H8Z",
  triangle: "M12 6.6L17 15.4H7Z",
} as const;

const ARMS = { up: "M9 2H15V9H9Z", right: "M15 9H22V15H15Z", down: "M9 15H15V22H9Z", left: "M2 9H9V15H2Z" } as const;
const CROSS_OUTLINE = "M9 2H15V9H22V15H15V22H9V15H2V9H9Z";

function drawingOf(pad: PadKey, letters: boolean): ReactNode {
  if (pad in ARMS || pad === "cursor")
    return (
      <>
        <path d={CROSS_OUTLINE} />
        {pad !== "cursor" && <path className="pad-solid" d={ARMS[pad as keyof typeof ARMS]} />}
      </>
    );
  if (pad in FACE_SHAPES)
    return (
      <>
        <circle cx="12" cy="12" r="10.6" />
        {letters ? (
          <text x="12" y="16.8">
            {NAMES[pad].letters}
          </text>
        ) : (
          <path d={FACE_SHAPES[pad as keyof typeof FACE_SHAPES]} />
        )}
      </>
    );
  if (pad === "touchpad")
    return (
      <>
        <rect x="1.2" y="4" width="21.6" height="14.5" rx="3" />
        <circle className="pad-solid" cx="12" cy="11.2" r="2.6" />
      </>
    );
  // A stick from above; pushed in, it is filled.
  const pressed = pad === "l3" || pad === "r3";
  return (
    <>
      <circle cx="12" cy="12" r="10.6" />
      <circle className={pressed ? "pad-solid" : undefined} cx="12" cy="12" r="7" />
      <text className={pressed ? "pad-on-solid" : undefined} x="12" y="16">
        {pad === "leftStick" || pad === "l3" ? "L" : "R"}
      </text>
    </>
  );
}

/** One button of the pad in use, as it is printed on it. */
export function PadGlyph({ pad }: { pad: PadKey }) {
  const letters = usePad((state) => state.family === "letters");
  const { name, letters: other } = NAMES[pad];
  if (
    pad === "l1" ||
    pad === "r1" ||
    pad === "l2" ||
    pad === "r2" ||
    pad === "options" ||
    pad === "share" ||
    pad === "ps"
  )
    return (
      <span className="pad-label" data-pad={pad}>
        {(letters && other) || name}
      </span>
    );
  return (
    <svg className="pad-glyph" viewBox="0 0 24 24" role="img" aria-label={(letters && other) || name}>
      {drawingOf(pad, letters)}
    </svg>
  );
}

interface PromptProps {
  keys?: string | readonly string[];
  pad?: PadKey | readonly PadKey[];
}

/** What to press on the device last used; nothing if that one has no button for it. */
export function Prompt({ keys = [], pad = [] }: PromptProps) {
  const device = usePad((state) => state.device);
  if (device === "pad") return [pad].flat().map((key) => <PadGlyph key={key} pad={key} />);
  return [keys].flat().map((key) => <kbd key={key}>{key}</kbd>);
}
