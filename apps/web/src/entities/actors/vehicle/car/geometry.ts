import {
  BufferAttribute,
  BufferGeometry,
  DoubleSide,
  MathUtils,
  Matrix3,
  Matrix4,
  Mesh,
  type Material,
  type MeshStandardMaterial,
  type Object3D,
  Vector3,
} from "three";

import type { Stuff } from "@arraona/engine";

import { PAGE, PAGE_HEIGHT, PAGE_WIDTH, mapMirrors } from "../cabin";
import { CONTROLS, type Palette, PANES, trimName, UNDER } from "../materials";
import { opticalGain } from "../optics";

export interface Piece {
  mesh: Mesh<BufferGeometry, MeshStandardMaterial>;
  /** From the mesh to the frame of the merged geometry. */
  matrix: Matrix4;
  /** Place in CONTROLS. */
  control?: number;
}

/** Every mesh under `nodes`, relative to `frame` or, without one, to the car. */
export function pieces(nodes: Object3D[], frame?: Object3D) {
  const list: Piece[] = [];
  const inverse = frame ? frame.matrixWorld.clone().invert() : new Matrix4();
  for (const root of nodes)
    root.traverse((node) => {
      if (node instanceof Mesh)
        list.push({ mesh: node as Piece["mesh"], matrix: inverse.clone().multiply(node.matrixWorld) });
    });
  return list;
}

/** Classify a mesh before merging so moving parts retain their control and material flags. */
function pieceDetails(mesh: Piece["mesh"], control: number | undefined, palette: Palette | null) {
  const { attributes, index: source } = mesh.geometry;
  const { position: from, normal: facing, color } = attributes;
  const channel = mesh.material.map?.channel;
  const uv = (channel && attributes[`uv${channel}`]) || attributes.uv;
  const name = trimName(mesh.material.name);
  const { slot, right } = materialSlots(mesh, palette, name);
  // Mirrors show the street behind, whatever stands in front of them.
  const open = name === "mirror";
  const [left, top, wide, high] = PAGE[name] ?? [0, 0, PAGE_WIDTH, PAGE_HEIGHT];
  // The boot is held at its foot and follows the lever at its neck.
  const boot = control !== undefined && CONTROLS[control] === "gear_boot";
  const flexHeight = mesh.userData.flexHeight as number | undefined;
  const pivotY = mesh.parent?.position.y ?? 0;
  if (boot) mesh.geometry.computeBoundingBox();
  const foot = mesh.geometry.boundingBox?.min.y ?? 0;
  const neck = mesh.geometry.boundingBox?.max.y ?? 1;
  return {
    source,
    from,
    facing,
    color,
    uv,
    slot,
    right,
    open,
    left,
    top,
    wide,
    high,
    boot,
    flexHeight,
    pivotY,
    foot,
    neck,
  };
}

/** Assign paired reflectors by car-space X, keeping the original batch and vertex buffers. */
function materialSlots(mesh: Piece["mesh"], palette: Palette | null, name: string) {
  if (!palette) return { slot: 0 };
  if (!name.startsWith("lamp_signal_") && name !== "zenki_amber") return { slot: palette.index(mesh.material, name) };
  return {
    slot: palette.index(mesh.material, `${name}_left`),
    right: palette.index(mesh.material, `${name}_right`),
  };
}

function mergeBuffers(list: Piece[]) {
  let vertices = 0;
  let corners = 0;
  for (const { mesh } of list) {
    vertices += mesh.geometry.attributes.position!.count;
    corners += mesh.geometry.index!.count;
  }
  const position = new Float32Array(vertices * 3);
  const normal = new Float32Array(vertices * 3);
  const uvs = new Float32Array(vertices * 2);
  const sky = new Uint8Array(vertices);
  const part = new Uint8Array(vertices * 4);
  const index = new Uint32Array(corners);
  return { position, normal, uvs, sky, part, index };
}

function assignRightSlot(
  { position, part }: ReturnType<typeof mergeBuffers>,
  start: number,
  end: number,
  right?: number,
) {
  if (right === undefined) return;
  for (let i = start; i < end; i++) if (position[i * 3]! > 0) part[i * 4] = right;
}

/** One geometry out of many, each vertex carrying its part of the palette and its share of sky. */
export function merge(list: Piece[], palette: Palette | null) {
  const buffers = mergeBuffers(list);
  const { position, normal, uvs, sky, part, index } = buffers;
  const p = new Vector3();
  const turn = new Matrix3();
  let v = 0;
  let c = 0;
  for (const { mesh, matrix, control } of list) {
    const {
      source,
      from,
      facing,
      color,
      uv,
      slot,
      right,
      open,
      left,
      top,
      wide,
      high,
      boot,
      flexHeight,
      pivotY,
      foot,
      neck,
    } = pieceDetails(mesh, control, palette);
    turn.getNormalMatrix(matrix);
    const gain = opticalGain(trimName(mesh.material.name));
    const start = v;
    for (let i = 0; i < source!.count; i++) index[c++] = v + source!.getX(i);
    for (let i = 0; i < from!.count; i++, v++) {
      p.fromBufferAttribute(from!, i)
        .applyMatrix4(matrix)
        .toArray(position, v * 3);
      p.fromBufferAttribute(facing!, i)
        .applyNormalMatrix(turn)
        .toArray(normal, v * 3);
      uvs[v * 2] = (left + uv!.getX(i) * wide) / PAGE_WIDTH;
      uvs[v * 2 + 1] = (top + uv!.getY(i) * high) / PAGE_HEIGHT;
      sky[v] = open || !color ? 255 : Math.round(color.getX(i) * 255);
      part[v * 4] = slot;
      part[v * 4 + 3] = gain;
      if (control === undefined) continue;
      part[v * 4 + 1] = control + 1;
      const weight = flexHeight
        ? MathUtils.clamp((position[v * 3 + 1]! - pivotY) / flexHeight, 0, 1)
        : boot
          ? (from!.getY(i) - foot) / (neck - foot)
          : 1;
      part[v * 4 + 2] = Math.round(255 * weight);
    }
    assignRightSlot(buffers, start, v, right);
  }
  return buildGeometry(buffers, list, palette);
}

function buildGeometry(buffers: ReturnType<typeof mergeBuffers>, list: Piece[], palette: Palette | null) {
  const { position, normal, uvs, sky, part, index } = buffers;
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(position, 3));
  geometry.setAttribute("normal", new BufferAttribute(normal, 3));
  geometry.setAttribute("uv", new BufferAttribute(uvs, 2));
  geometry.setAttribute("aSky", skyAttribute(sky));
  geometry.setAttribute("aPart", new BufferAttribute(part, 4));
  geometry.setIndex(new BufferAttribute(index, 1));
  const mirror = palette?.names.indexOf("mirror") ?? -1;
  if (mirror >= 0 && list.some(({ mesh }) => trimName(mesh.material.name) === "mirror")) mapMirrors(geometry, mirror);
  return geometry;
}

/** The share of sky each vertex sees. */
function skyAttribute(sky: Uint8Array) {
  return new BufferAttribute(
    Float32Array.from(sky, (value) => value / 255),
    1,
  );
}

/** Map model part names to the damage material used by the engine. */
export function stuffOf(name: string): Stuff {
  if (name === "paint") return "skin";
  if (name.startsWith("glass")) return "glass";
  if (name.startsWith("lens_") && name in PANES) return "lens";
  if (name.startsWith("lamp_") && name !== "lamp_housing" && name !== "lamp_red_dash") return "lamp";
  return UNDER.includes(name) ? "under" : "trim";
}

/** Configure shading for the wheel geometry reused across axles. */
export function configureWheelMaterial(
  rolling: Material,
  bakedWheel: boolean,
  wheel: BufferGeometry,
  distant?: BufferGeometry,
) {
  if (bakedWheel) {
    rolling.side = DoubleSide;
    // The merged geometry already packs the donor's second UV set into uv.
    for (const geometry of [wheel, distant]) {
      if (geometry) geometry.setAttribute("uv1", geometry.getAttribute("uv"));
    }
  }
}

/** Build the simplified geometry used beyond the detailed car range. */
export function distantGeometry(
  source: Object3D,
  palette: Palette,
  rollingGeometry: (node: Object3D) => BufferGeometry,
) {
  const distant = source.getObjectByName("distant");
  const distantBody = pieces(distant ? [distant] : []);
  const isPaint = ({ mesh }: Piece) => mesh.material.name === "paint";
  const distantWheel = source.getObjectByName("distant_wheel");
  return distantBody.length && distantWheel
    ? {
        paint: merge(distantBody.filter(isPaint), null),
        trim: merge(
          distantBody.filter((piece) => !isPaint(piece)),
          palette,
        ),
        wheel: rollingGeometry(distantWheel),
      }
    : null;
}
