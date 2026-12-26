import { useFrame, useStore, useThree } from "@react-three/fiber";
import { useEffect, useRef } from "react";

import { onTrack, useGame } from "@arraona/shared";
import { isSettled } from "../world/city";
import { scenePipeline } from "./env/webgpu-effects";

const SMOOTH_FRAMES = 12;
const MAX_WARMUP_SECONDS = 25;

interface Listeners {
  /** Stops the frames while true. */
  compiling: (active: boolean) => void;
  compiled: () => void;
  failed: (error: unknown) => void;
}

/**
 * Compiles the scene once the frames have stopped: Three leaves the scene pass outputs set whenever compiling yields,
 * and anything drawn then gets broken shaders. Stopping the frames takes effect after the current one has drawn.
 */
function useShaderCompile({ compiling, compiled, failed }: Listeners) {
  const state = useRef<"waiting" | "stopping" | "compiling" | "ready">("waiting");
  const mounted = useRef(true);
  const stopped = useThree((s) => s.frameloop === "never");
  const store = useStore();
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    if (!stopped || state.current !== "stopping") return;
    state.current = "compiling";
    // Fiber still draws the frames already asked for after its loop is set to never.
    store.getState().internal.frames = 0;
    void scenePipeline
      .current!.compile()
      .finally(() => compiling(false))
      .then(
        () => {
          if (!mounted.current) return;
          state.current = "ready";
          compiled();
        },
        (error: unknown) => {
          if (!mounted.current) return;
          console.error("[Arraona] Shader warmup failed", error);
          failed(error);
          state.current = "ready";
        },
      );
  }, [stopped, store, compiling, compiled, failed]);
  return {
    /** Whether this call asked for the compilation, which happens once. */
    request() {
      if (state.current !== "waiting") return false;
      state.current = "stopping";
      compiling(true);
      return true;
    },
    ready: () => state.current === "ready",
  };
}

/**
 * Shaders compile on first use, which freezes whole frames. The loading screen stays up until the city is built,
 * everything is compiled and the picture runs steadily; that last part only for a limited time, as some machines never
 * get there.
 */
export function SceneReady({ compiling, failed }: Pick<Listeners, "compiling" | "failed">) {
  const elapsed = useRef(0);
  const smooth = useRef(0);
  const shaders = useShaderCompile({
    compiling,
    compiled: () => {
      smooth.current = 0;
    },
    failed,
  });
  function steadyFrames(delta: number) {
    // A frame drawn while the loop is stopped gets the whole timestamp as its delta.
    elapsed.current += Math.min(delta, 1);
    smooth.current = delta < 0.1 ? smooth.current + 1 : 0;
    return elapsed.current > (onTrack ? 0.25 : 2) && smooth.current >= SMOOTH_FRAMES;
  }
  useFrame((_, delta) => {
    if (useGame.getState().phase !== "loading" || !isSettled()) return;
    const steady = steadyFrames(delta);
    if (steady && shaders.request()) return;
    if ((steady && shaders.ready()) || elapsed.current > MAX_WARMUP_SECONDS) useGame.setState({ phase: "menu" });
  });
  return null;
}
