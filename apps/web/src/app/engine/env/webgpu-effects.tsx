import { useEffect, useMemo } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import { profile, record, useGame } from "@arraona/shared";
import type { WebGPURenderer } from "three/webgpu";
import { session } from "../frame-capture";
import { createWebGpuPipeline } from "./webgpu-pipeline";

export function WebGpuEffects() {
  const renderer = useThree((s) => s.gl) as unknown as WebGPURenderer;
  const scene = useThree((s) => s.scene);
  const camera = useThree((s) => s.camera);
  const quality = useGame((s) => s.quality);
  const pipeline = useMemo(
    () => createWebGpuPipeline(renderer, camera, scene, quality),
    [renderer, camera, scene, quality],
  );
  useEffect(
    () => () => {
      session?.abort("Renderer disposed");
      pipeline.dispose();
    },
    [pipeline],
  );
  useFrame(() => {
    if (!profile) return pipeline.render();
    session?.begin(renderer.backend);
    const start = performance.now();
    pipeline.render();
    record(profile.renderSubmission, start);
    session?.end();
  }, 1);
  return null;
}
