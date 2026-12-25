import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { Suspense, useEffect, useRef, useState, type ComponentProps } from "react";
import { PCFShadowMap, ShaderChunk } from "three";
import { Effects } from "./env/effects";
import { Environment } from "./env/environment";
import { QUALITY } from "./env/quality";
import { FrameDriver } from "./frame-driver";
import { onTrack, runtime, START_Z, useGame } from "@arraona/shared";
import { TestTrack } from "../world/test-track-scene";
import { Gameplay } from "./player/gameplay";
import { City, isSettled } from "../world/city";
import { compileOffscreen, recommendQuality, sunShadowChunk } from "../world/render-output";
import { groundHeight } from "~/shared/world";
import type { Session } from "./player/session/session";
import {
  createRenderer,
  selectRenderer,
  setRendererIdentity,
  webglFallback,
  type RenderBackend,
} from "./render-backend";

const SMOOTH_FRAMES = 12;
const MAX_WARMUP_SECONDS = 25;

function warmingUp() {
  return useGame.getState().phase === "loading" && isSettled();
}

/**
 * Shaders compile on first use, which freezes whole frames. The loading screen stays up until the city is built,
 * everything is compiled and the picture runs steadily; that last part only for a limited time, as some machines never
 * get there.
 */
function SceneReady({ failed }: { failed: (error: unknown) => void }) {
  const elapsed = useRef(0);
  const smooth = useRef(0);
  const shaders = useRef<"waiting" | "compiling" | "ready">("waiting");
  const generation = useRef(0);
  useEffect(
    () => () => {
      generation.current++;
    },
    [],
  );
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
    if (!warmingUp()) return;
    if (!("isWebGPURenderer" in gl) && gl.getContext().isContextLost()) return;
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
          failed(error);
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

function useRendererBackend() {
  const sessionRef = useRef<Session | null>(null);
  const [backend, setBackend] = useState<RenderBackend | null>(null);
  const selection = useRef<Promise<RenderBackend> | null>(null);
  const mounted = useRef(false);

  useEffect(() => {
    let active = true;
    // StrictMode can detach and reattach effects while preserving the R3F root.
    mounted.current = true;
    const pending = (selection.current ??= selectRenderer());
    void pending.then((result) => {
      if (active) setBackend(result);
    });
    return () => {
      active = false;
      mounted.current = false;
      queueMicrotask(() => {
        if (mounted.current) return;
        selection.current = null;
        void pending.then((result) => result.device?.destroy());
        sessionRef.current?.dispose();
        sessionRef.current = null;
      });
    };
  }, []);

  useEffect(() => {
    if (!backend?.device) return;
    let active = true;
    void backend.device.lost.then((info) => {
      if (!active) return;
      const reason = `WebGPU device lost: ${info.message || info.reason}`;
      if (sessionRef.current) {
        sessionRef.current.input.prepareCanvasReplacement();
        sessionRef.current.canvas.dataset.rendererReason = reason;
      }
      setBackend(webglFallback(backend.requested, reason));
    });
    return () => {
      active = false;
    };
  }, [backend]);

  return { backend, setBackend, sessionRef };
}

function configureCanvas(
  { gl }: Parameters<NonNullable<ComponentProps<typeof Canvas>["onCreated"]>>[0],
  backend: RenderBackend,
) {
  // Install before any built-in material is compiled, including the warmup pass.
  ShaderChunk.shadowmap_pars_fragment = sunShadowChunk;
  if (backend.requested === "webgl2") {
    const recommendedQuality = recommendQuality(gl);
    const { automaticQuality, quality: current } = useGame.getState();
    useGame.setState({ recommendedQuality, quality: automaticQuality ? recommendedQuality : current });
  }
  // Asking for errors waits for the compiler and freezes the frame.
  if (backend.effective === "webgl2") gl.debug.checkShaderErrors = import.meta.env.DEV;
}

export default function GameCanvas() {
  const quality = useGame((s) => s.quality);
  const { backend, setBackend, sessionRef } = useRendererBackend();

  if (!backend) return null;
  return (
    <Canvas
      key={backend.effective}
      flat
      frameloop="demand"
      shadows={{ type: PCFShadowMap }}
      dpr={[1, QUALITY[quality].maxDpr]}
      camera={{ fov: 58, near: 0.2, far: 6000 }}
      gl={async ({ canvas }) => {
        try {
          if (!(canvas instanceof HTMLCanvasElement)) throw new Error("Expected an HTML canvas");
          const renderer = await createRenderer(canvas, backend);
          setRendererIdentity(canvas, backend, renderer);
          runtime.webgpu = backend.effective === "webgpu";
          return renderer;
        } catch (error) {
          const reason = `Renderer initialization failed: ${String(error)}`;
          if (backend.effective === "webgpu") {
            backend.device?.destroy();
            setBackend(webglFallback(backend.requested, reason));
          } else {
            useGame.setState({ error: reason });
          }
          throw error;
        }
      }}
      onCreated={(state) => configureCanvas(state, backend)}
    >
      <WorldGraphics />
      <Suspense fallback={null}>
        <Gameplay sessionRef={sessionRef} />
      </Suspense>
      <MenuCamera />
      <SceneReady
        failed={(error) => {
          if (backend.effective !== "webgpu") return;
          sessionRef.current?.input.prepareCanvasReplacement();
          backend.device?.destroy();
          setBackend(webglFallback(backend.requested, `WebGPU shader preparation failed: ${String(error)}`));
        }}
      />
      <FrameDriver />
      <Effects />
    </Canvas>
  );
}
