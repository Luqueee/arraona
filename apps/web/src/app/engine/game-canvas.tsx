import { Canvas, useFrame } from "@react-three/fiber";
import { Suspense, useEffect, useRef, useState, type ComponentProps } from "react";
import { PCFShadowMap } from "three";
import { Effects } from "./env/effects";
import { Environment } from "./env/environment";
import { QUALITY } from "./env/quality";
import { FrameDriver } from "./frame-driver";
import { onTrack, START_Z, useGame } from "@arraona/shared";
import { TestTrack } from "../world/test-track-scene";
import { Gameplay } from "./player/gameplay";
import { City, isSettled } from "../world/city";
import { recommendQuality } from "../world/render-output";
import { scenePipeline } from "./env/webgpu-effects";
import { groundHeight } from "~/shared/world";
import type { Session } from "./player/session/session";
import { createRenderer, selectRenderer, setRendererIdentity, type RenderBackend } from "./render-backend";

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
  function steadyFrames() {
    return elapsed.current > (onTrack ? 0.25 : 2) && smooth.current >= SMOOTH_FRAMES;
  }
  useFrame((_, delta) => {
    if (!warmingUp()) return;
    elapsed.current += delta;
    smooth.current = delta < 0.1 ? smooth.current + 1 : 0;
    const steady = steadyFrames();
    if (steady && shaders.current === "waiting") {
      shaders.current = "compiling";
      const current = generation.current;
      void scenePipeline.current!.compile().then(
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

function WorldGraphics() {
  return (
    <>
      <Environment />
      {onTrack ? <TestTrack /> : <City />}
    </>
  );
}

function useRendererBackend() {
  const sessionRef = useRef<Session | null>(null);
  const [backend, setBackend] = useState<RenderBackend | null>(null);
  const selection = useRef<Promise<RenderBackend> | null>(null);
  const mounted = useRef(false);
  const retries = useRef(0);

  useEffect(() => {
    let active = true;
    // StrictMode can detach and reattach effects while preserving the R3F root.
    mounted.current = true;
    const pending = (selection.current ??= selectRenderer());
    void pending.then(
      (result) => {
        if (active) setBackend(result);
      },
      (error: unknown) => {
        if (active)
          useGame.setState({ error: `El juego necesita un navegador compatible con WebGPU. Motivo: ${String(error)}` });
      },
    );
    return () => {
      active = false;
      mounted.current = false;
      queueMicrotask(() => {
        if (mounted.current) return;
        const current = selection.current;
        selection.current = null;
        void current?.then(
          (result) => result.device.destroy(),
          () => {},
        );
        sessionRef.current?.dispose();
        sessionRef.current = null;
      });
    };
  }, []);

  useDeviceRecovery({ backend, setBackend, sessionRef, selection, retries, mounted });
  return { backend, sessionRef };
}

function useDeviceRecovery({
  backend,
  setBackend,
  sessionRef,
  selection,
  retries,
  mounted,
}: {
  backend: RenderBackend | null;
  setBackend: React.Dispatch<React.SetStateAction<RenderBackend | null>>;
  sessionRef: React.RefObject<Session | null>;
  selection: React.RefObject<Promise<RenderBackend> | null>;
  retries: React.RefObject<number>;
  mounted: React.RefObject<boolean>;
}) {
  useEffect(() => {
    if (!backend) return;
    let active = true;
    void backend.device.lost.then((info) => {
      if (!active) return;
      const reason = `WebGPU device lost: ${info.message || info.reason}`;
      sessionRef.current?.input.prepareCanvasReplacement();
      setBackend(null);
      if (retries.current++ >= 1) {
        useGame.setState({ error: `El juego necesita un navegador compatible con WebGPU. Motivo: ${reason}` });
        return;
      }
      const pending = selectRenderer();
      selection.current = pending;
      void pending.then(
        (result) => {
          if (mounted.current) setBackend(result);
          else result.device.destroy();
        },
        (error: unknown) => {
          if (mounted.current)
            useGame.setState({
              error: `El juego necesita un navegador compatible con WebGPU. Motivo: ${String(error)}`,
            });
        },
      );
    });
    return () => {
      active = false;
    };
  }, [backend, mounted, retries, selection, sessionRef, setBackend]);
}

function configureCanvas({ gl }: Parameters<NonNullable<ComponentProps<typeof Canvas>["onCreated"]>>[0]) {
  const recommendedQuality = recommendQuality(gl);
  const { automaticQuality, quality: current } = useGame.getState();
  useGame.setState({ recommendedQuality, quality: automaticQuality ? recommendedQuality : current });
}

export default function GameCanvas() {
  const quality = useGame((s) => s.quality);
  const { backend, sessionRef } = useRendererBackend();

  if (!backend) return null;
  return (
    <Canvas
      key={backend.adapter}
      flat
      frameloop="demand"
      shadows={{ type: PCFShadowMap }}
      dpr={[1, QUALITY[quality].maxDpr]}
      camera={{ fov: 58, near: 0.2, far: 6000 }}
      gl={async ({ canvas }) => {
        try {
          if (!(canvas instanceof HTMLCanvasElement)) throw new Error("Expected an HTML canvas");
          const renderer = await createRenderer(canvas, backend);
          setRendererIdentity(canvas, backend);
          return renderer;
        } catch (error) {
          backend.device.destroy();
          useGame.setState({ error: `El juego necesita un navegador compatible con WebGPU. Motivo: ${String(error)}` });
          throw error;
        }
      }}
      onCreated={configureCanvas}
    >
      <WorldGraphics />
      <Suspense fallback={null}>
        <Gameplay sessionRef={sessionRef} />
      </Suspense>
      <MenuCamera />
      <SceneReady
        failed={(error) => {
          backend.device.destroy();
          useGame.setState({ error: `El juego necesita un navegador compatible con WebGPU. Motivo: ${String(error)}` });
        }}
      />
      <FrameDriver />
      <Effects />
    </Canvas>
  );
}
