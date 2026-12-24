import { useEffect, useRef } from "react";
import { useGame } from "@arraona/shared";
import { usePad, usePadFocus } from "./pad";
import { PadKeyboard } from "./pad-keyboard";
import "../common/ui.css";
import "./pad.css";

/** The one about the sound waits for the click it asks for, up to this long, milliseconds. */
const SOUND_NOTICE_TIME = 15_000;

/** What happens to the pad itself, over whatever is open. */
function PadNotice() {
  const notice = usePad((state) => state.notice);
  const box = useRef<HTMLParagraphElement>(null);

  useEffect(() => {
    if (!notice) return;
    const element = box.current!;
    // On top even of the pause menu, which opens in the same breath.
    const opening = requestAnimationFrame(() => element.showPopover());
    const timer = setTimeout(() => usePad.setState({ notice: null }), notice.time);
    return () => {
      clearTimeout(timer);
      cancelAnimationFrame(opening);
      element.hidePopover();
    };
  }, [notice]);

  return (
    <p ref={box} popover="manual" role="status" className="ui swatch pad-notice">
      {notice?.text}
    </p>
  );
}

/** Not every browser lets a pad start the sound: then says once what will. */
function useSoundNotice() {
  useEffect(() => {
    const stop = useGame.subscribe(({ phase }) => {
      if (phase !== "playing" || usePad.getState().device !== "pad") return;
      stop();
      if (navigator.userActivation?.hasBeenActive !== false) return;
      const text = "Para oír el juego, haz clic o pulsa una tecla una vez.";
      const notice = { text, time: SOUND_NOTICE_TIME };
      usePad.setState({ notice });
      const heard = new AbortController();
      const clear = () => {
        heard.abort();
        if (usePad.getState().notice === notice) usePad.setState({ notice: null });
      };
      for (const gesture of ["pointerdown", "keydown"])
        window.addEventListener(gesture, clear, { signal: heard.signal, capture: true });
    });
    return stop;
  }, []);
}

/** Everything the interface needs to work with a pad. Mounted once, after all that it may have to cover. */
export function PadLayer() {
  usePadFocus();
  useSoundNotice();
  return (
    <>
      <PadKeyboard />
      <PadNotice />
    </>
  );
}
