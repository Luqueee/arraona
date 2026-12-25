import { type DataTexture, type Group } from "three";
import { runtime, type CellId } from "@arraona/shared";
import type { Chunked } from "@arraona/engine";
import { ChunkMesh, type ChunkOptions } from "./chunk-mesh";
import { fingerprintMesh, loadGraphicsAux, matchingHierarchy } from "./ground/graphics-aux";
import type { Uploader } from "./upload";

export function loadAuxiliary(id: CellId, cancel: (() => void)[]) {
  const controller = new AbortController();
  const auxiliary = new URLSearchParams(location.search).has("graphics-aux")
    ? loadGraphicsAux(id, controller.signal)
    : null;
  if (auxiliary) cancel.push(() => controller.abort());
  return auxiliary;
}

type Kind = "facade" | "solid" | "detail" | "rail";
interface UploadContext {
  group: Group;
  map: DataTexture;
  cancel: (() => void)[];
  auxiliary: ReturnType<typeof loadGraphicsAux> | null;
  current: () => boolean;
  start: () => void;
  finish: () => void;
  uploader: Uploader;
}

export function chunkAdder({ group, map, cancel, auxiliary, current, start, finish, uploader }: UploadContext) {
  return (chunked: Chunked | null, options: ChunkOptions, kind?: Kind) => {
    if (!chunked) return;
    start();
    cancel.push(
      uploader.add(chunked, (geometry) => {
        const mesh = new ChunkMesh(geometry, chunked, options);
        if (runtime.webgpu) mesh.userData.streetLight = map;
        if (auxiliary && kind) {
          const fingerprints = fingerprintMesh(chunked);
          if (fingerprints) {
            const boxes = chunked.boxes;
            void Promise.all([auxiliary, fingerprints])
              .then(([file, hashes]) => {
                if (!current() || !file) return;
                const nodes = matchingHierarchy(file.meshes[kind], hashes, boxes);
                if (nodes) mesh.setHierarchy(nodes);
              })
              .catch(() => {});
          }
        }
        group.add(mesh);
        mesh.updateMatrixWorld(true);
        finish();
      }),
    );
  };
}
