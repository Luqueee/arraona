import { useFrame, useThree } from "@react-three/fiber";
import { useEffect } from "react";
import { useGame } from "@arraona/shared";
import { observePlayers } from "./player-telemetry";

/** Enough frames after a change for fades, shadows and reflections to settle. */
const SETTLE_FRAMES = 30;
/** The view behind the menu turns slowly and does not need more, milliseconds. */
const MENU_INTERVAL = 1000 / 30;

const isRunning = () => {
  const { phase } = useGame.getState();
  return phase === "playing" || phase === "loading";
};

/**
 * Decides when the canvas draws: always while driving or loading, at a low rate behind the menu, and otherwise only
 * after a change. Needs a canvas with frameloop="demand".
 */
export function FrameDriver() {
  const clock = useThree((s) => s.clock);
  const canvas = useThree((s) => s.gl.domElement);
  useEffect(() => observePlayers(canvas), [canvas]);
  const invalidate = useThree((s) => s.invalidate);
  // Stopped while shaders compile; nothing restarts the frames by itself afterwards.
  const frameloop = useThree((s) => s.frameloop);

  useFrame(() => {
    if (isRunning()) invalidate();
  });

  useEffect(() => {
    const wake = () => {
      // The time without frames did not happen for anything that moves.
      clock.oldTime = performance.now();
      invalidate(SETTLE_FRAMES);
    };
    wake();
    const unsubscribe = useGame.subscribe(({ phase }, before) => {
      if (phase !== before.phase || !isRunning()) wake();
    });
    const menu = setInterval(() => {
      if (useGame.getState().phase === "menu" && document.hasFocus()) invalidate();
    }, MENU_INTERVAL);
    window.addEventListener("focus", wake);
    return () => {
      unsubscribe();
      clearInterval(menu);
      window.removeEventListener("focus", wake);
    };
  }, [clock, invalidate, frameloop]);

  return null;
}
