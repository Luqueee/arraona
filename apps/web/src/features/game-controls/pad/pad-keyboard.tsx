import { useEffect, useState } from "react";
import { pads } from "~/entities/input";
import { Dialog } from "../common/dialog";
import { onFrame } from "../common/frame";
import { onWrite, usePad, usePadPress } from "./pad";
import { PadGlyph } from "./pad-glyph";

/** Accents are left out: every search in the game ignores them. */
const ROWS = ["1234567890", "qwertyuiop", "asdfghjklñ", "zxcvbnmç'-"];
/** Holding the button goes on deleting: seconds before that, and between letters. */
const DELETE_AFTER = 0.4;
const DELETE_EVERY = 0.07;

/** React only hears of a change made through the element's own setter. */
const setValue =
  typeof window !== "undefined" && Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;

function Keys({ input, onClose }: { input: HTMLInputElement; onClose: () => void }) {
  const [text, setText] = useState(input.value);
  const device = usePad((state) => state.device);

  // Whoever takes the real keyboard goes on writing in the box itself.
  useEffect(() => {
    if (device === "keys") onClose();
  }, [device, onClose]);

  const change = (next: string) => {
    if (setValue) setValue.call(input, next);
    input.dispatchEvent(new Event("input", { bubbles: true }));
    setText(input.value);
  };
  const erase = () => change(input.value.slice(0, -1));

  usePadPress((button) => {
    if (button === "square") erase();
    else if (button === "triangle") change(`${input.value} `);
    else if (button === "r2") onClose();
    else return false;
    return true;
  });

  useEffect(() => {
    let last = performance.now();
    let next = DELETE_AFTER;
    return onFrame((now) => {
      next = pads.sample() && pads.isDown("square") ? next - Math.min(0.1, (now - last) / 1000) : DELETE_AFTER;
      last = now;
      if (next > 0) return;
      next = DELETE_EVERY;
      change(input.value.slice(0, -1));
    });
    // `change` only touches the box, which stays the same.
  }, [input]);

  return (
    <Dialog label="Escribir" className="ui keyboard swatch" onClose={onClose}>
      <output className="keyboard-text" aria-label={input.getAttribute("aria-label") ?? undefined}>
        {text || <span>{input.placeholder}</span>}
      </output>
      {ROWS.map((row) => (
        <div key={row} className="keyboard-row">
          {[...row].map((letter) => (
            <button
              key={letter}
              type="button"
              className="button"
              data-autofocus={letter === "g" || undefined}
              onClick={() => change(input.value + letter)}
            >
              {letter}
            </button>
          ))}
        </div>
      ))}
      <div className="keyboard-row">
        <button type="button" className="button" onClick={() => change(`${input.value} `)}>
          Espacio <PadGlyph pad="triangle" />
        </button>
        <button type="button" className="button" onClick={erase}>
          Borrar <PadGlyph pad="square" />
        </button>
        <button type="button" className="button button-main" onClick={onClose}>
          Aceptar <PadGlyph pad="r2" />
        </button>
      </div>
    </Dialog>
  );
}

/** For writing in a text box without a keyboard. Opens when the pad accepts one. */
export function PadKeyboard() {
  const [input, setInput] = useState<HTMLInputElement | null>(null);
  const [close] = useState(() => () => setInput(null));
  useEffect(() => onWrite(setInput), []);
  return input && <Keys input={input} onClose={close} />;
}
