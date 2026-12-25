import {
  BufferAttribute,
  BufferGeometry,
  Group,
  Loader,
  Mesh,
  MeshStandardMaterial,
  SRGBColorSpace,
  Texture,
} from "three";

import type { Finish, Reply, Vehicle } from "./model";

function mountGroups({ points, tilt, popups, dials }: Vehicle) {
  const scene = new Group();
  if (dials) scene.userData.dials = dials;
  const groups = new Map<string, Group>();
  function group(name: string) {
    let node = groups.get(name);
    if (!node) {
      node = new Group();
      node.name = name;
      groups.set(name, node);
      scene.add(node);
    }
    return node;
  }
  for (const [name, point] of Object.entries(points)) {
    const node = group(name);
    node.position.fromArray(point);
    if (dials?.tilt && name.startsWith("needle_")) node.rotation.x = (dials.tilt * Math.PI) / 180;
  }
  for (const [name, angles] of Object.entries(popups ?? {})) group(name).userData.openAngles = angles;
  group("steering_wheel").rotation.x = -tilt;
  group("glass");
  return { scene, group };
}

function mount(vehicle: Vehicle) {
  const { scene, group } = mountGroups(vehicle);
  const { atlas, parts } = vehicle;
  const texture = atlas ? new Texture(atlas) : null;
  if (texture) {
    texture.colorSpace = SRGBColorSpace;
    texture.flipY = false;
    texture.needsUpdate = true;
  }
  const materials = new Map<Finish, MeshStandardMaterial>();
  for (const part of parts) {
    const { mesh, finish } = part;
    let material = materials.get(finish);
    if (!material) {
      material = new MeshStandardMaterial({
        name: finish.name,
        metalness: finish.metalness,
        roughness: finish.roughness,
        map: finish.textured ? texture : null,
      });
      material.color.fromArray(finish.color);
      materials.set(finish, material);
    }
    const geometry = new BufferGeometry();
    geometry.setAttribute("position", new BufferAttribute(mesh.positions, 3));
    geometry.setAttribute("normal", new BufferAttribute(mesh.normals, 3));
    geometry.setAttribute("uv", new BufferAttribute(mesh.uv, 2));
    geometry.setIndex(new BufferAttribute(mesh.indices, 1));
    const node = new Mesh(geometry, material);
    node.matrixAutoUpdate = false;
    node.matrix.fromArray(part.matrix);
    if (part.flexHeight) node.userData.flexHeight = part.flexHeight;
    group(part.group).add(node);
  }
  return { scene };
}

/** R3F caches the result by URL, just as it does for GLTFLoader. */
export class Kn5Loader extends Loader<{ scene: Group }> {
  /** Decode off the render thread and release the worker before handing the result to Three. */
  override load(
    url: string,
    onLoad: (value: { scene: Group }) => void,
    _progress?: (event: ProgressEvent) => void,
    onError?: (error: unknown) => void,
  ) {
    const worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
    const fail = (reason: unknown) => {
      worker.terminate();
      onError?.(reason);
    };
    worker.onerror = (event) => fail(new Error(event.message));
    worker.onmessageerror = () => fail(new Error("Invalid KN5 worker message"));
    worker.onmessage = ({ data }: MessageEvent<Reply>) => {
      worker.terminate();
      if ("error" in data) {
        onError?.(new Error(data.error));
        return;
      }
      try {
        onLoad(mount(data));
      } catch (error) {
        data.atlas?.close();
        onError?.(error);
      }
    };
    worker.postMessage(url);
  }
}
