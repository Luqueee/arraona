import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { Suspense, useEffect, useRef, useState } from "react";
import { PCFShadowMap, ShaderChunk } from "three";
import { Effects } from "./env/effects";
import { Environment } from "./env/environment";
import { QUALITY } from "./env/quality";
import { FrameDriver } from "./frame-driver";
import { onTrack, START_Z, useGame } from "@arraona/shared";
import { TestTrack } from "../world/test-track-scene";
import { Gameplay } from "./player/gameplay";
import { City, isSettled } from "../world/city";
import { compileOffscreen, recommendQuality, sunShadowChunk } from "../world/render-output";
import { groundHeight } from "~/shared/world";

const SMOOTH_FRAMES = 12;
const MAX_WARMUP_SECONDS = 25;

/**
 * Shaders compile on first use, which freezes whole frames. The loading screen stays up until the city is built,
 * everything is compiled and the picture runs steadily; that last part only for a limited time, as some machines never
 * get there.
 */
function SceneReady() {
  const elapsed = useRef(0);
  const smooth = useRef(0);
  const shaders = useRef<"waiting" | "compiling" | "ready">("waiting");
  const generation = useRef(0);
  useContextRecovery(() => {
    generation.current++;
    elapsed.current = 0;
    smooth.current = 0;
    shaders.current = "waiting";
  });
  function steadyFrames() {
    return elapsed.current > (onTrack ? 0.25 : 2) && smooth.current >= SMOOTH_FRAMES;
  }
  useFrame(({ gl, scene, camera }, delta) => {
    if (useGame.getState().phase !== "loading" || !isSettled() || gl.getContext().isContextLost()) return;
    elapsed.current += delta;
    smooth.current = delta < 0.1 ? smooth.current + 1 : 0;
    const steady = steadyFrames();
    if (steady && shaders.current === "waiting") {
      shaders.current = "compiling";
      const current = generation.current;
      void compileOffscreen(gl, scene, camera).then(
        () => {
          if (current !== generation.current) return;
          shaders.current = "ready";
          smooth.current = 0;
        },
        (error: unknown) => {
          if (current !== generation.current) return;
          console.error("[Arraona] Shader warmup failed", error);
          shaders.current = "ready";
        },
      );
      return;
    }
    if ((steady && shaders.current === "ready") || elapsed.current > MAX_WARMUP_SECONDS) {
      useGame.setState({ phase: "menu" });
    }
  });
  return null;
}

function useContextRecovery(lost: () => void) {
  const gl = useThree((state) => state.gl);
  const invalidate = useThree((state) => state.invalidate);
  useEffect(() => {
    const restored = () => invalidate();
    gl.domElement.addEventListener("webglcontextlost", lost);
    gl.domElement.addEventListener("webglcontextrestored", restored);
    return () => {
      gl.domElement.removeEventListener("webglcontextlost", lost);
      gl.domElement.removeEventListener("webglcontextrestored", restored);
    };
  }, [gl, invalidate, lost]);
}

/** Plaça del Doctor Robert, between the town hall and Sant Fèlix. */
const focus = { x: 158, z: 185 };

/** Slow aerial turn behind the menu. Runs after Gameplay so it wins the camera until the player starts. */
function MenuCamera() {
  useFrame(({ camera, clock }) => {
    const { phase } = useGame.getState();
    if (phase !== "menu" && phase !== "loading") return;
    if (onTrack) {
      camera.position.set(6, 2.8, START_Z + 6);
      camera.lookAt(-2, 0.6, START_Z + 1);
      return;
    }
    const baseY = groundHeight(focus.x, focus.z);
    const angle = 2.4 + clock.elapsedTime * 0.025;
    camera.position.set(focus.x + Math.sin(angle) * 95, baseY + 48, focus.z + Math.cos(angle) * 95);
    camera.lookAt(focus.x, baseY + 8, focus.z);
  }, 0.5);
  return null;
}

// City meshes live only in WebGL buffers. Reopen the stage and regenerate lighting
// after a context reset without remounting gameplay or losing the network session.
function WorldGraphics() {
  const canvas = useThree((s) => s.gl.domElement);
  const [generation, setGeneration] = useState(0);
  useEffect(() => {
    const restore = () => setGeneration((n) => n + 1);
    canvas.addEventListener("webglcontextrestored", restore);
    return () => canvas.removeEventListener("webglcontextrestored", restore);
  }, [canvas]);
  return (
    <>
      <Environment key={`lighting-${generation}`} />
      {onTrack ? <TestTrack /> : <City key={generation} />}
    </>
  );
}

export default function GameCanvas() {
  const quality = useGame((s) => s.quality);
  return (
    <Canvas
      flat
      frameloop="demand"
      shadows={{ type: PCFShadowMap }}
      dpr={[1, QUALITY[quality].maxDpr]}
      camera={{ fov: 58, near: 0.2, far: 6000 }}
      gl={{ antialias: false, stencil: false, powerPreference: "high-performance" }}
      onCreated={({ gl }) => {
        // Install before any built-in material is compiled, including the warmup pass.
        ShaderChunk.shadowmap_pars_fragment = sunShadowChunk;
        const recommendedQuality = recommendQuality(gl);
        const { automaticQuality, quality: current } = useGame.getState();
        useGame.setState({ recommendedQuality, quality: automaticQuality ? recommendedQuality : current });
        // Asking for errors waits for the compiler and freezes the frame.
        gl.debug.checkShaderErrors = import.meta.env.DEV;
      }}
    >
      <WorldGraphics />
      <Suspense fallback={null}>
        <Gameplay />
      </Suspense>
      <MenuCamera />
      <SceneReady />
      <FrameDriver />
      <Effects />
    </Canvas>
  );
}
