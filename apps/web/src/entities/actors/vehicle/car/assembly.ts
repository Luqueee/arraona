import {
  Box3,
  BufferGeometry,
  Color,
  type Group,
  InstancedMesh,
  type Material,
  Matrix4,
  Mesh,
  type MeshStandardMaterial,
  type Object3D,
  type Texture,
} from "three";

import * as Engine from "@arraona/engine";
import type { CarSize } from "@arraona/shared";
import { groundHeight } from "~/shared/world";

import { bonnetPose, bonnetRange, cabinTrim, type cockpits } from "../cabin";
import { NEEDLES, PANE_ORDER, Palette } from "../materials";
import { runningGearShadow, Wheels, wheelShell } from "../running-gear";
import { addControls } from "./controls";
import type { CarFittings } from "./fittings";
import { type Piece, pieces, merge, stuffOf, distantGeometry } from "./geometry";

/** Fit rolling parts to the wheel radius, adding a shell for baked wheels. */
function fitWheel(node: Object3D, segments: number, size: CarSize, palette: Palette) {
  const parts = pieces([node], node);
  const bounds = new Box3();
  const box = new Box3();
  for (const { mesh, matrix } of parts) {
    const geometry = mesh.geometry;
    if (!geometry.boundingBox) geometry.computeBoundingBox();
    bounds.union(box.copy(geometry.boundingBox!).applyMatrix4(matrix));
  }
  const fit = Engine.wheelFit(bounds, size.wheelRadius);
  for (const part of parts) part.matrix.premultiply(fit);
  if (segments) parts.push(...pieces(wheelShell(size, segments)));
  return merge(parts, palette);
}

/** Register near wheels, brake calipers and shadow casters before the distant model. */
function prepareRunningGear(source: Object3D, size: CarSize, palette: Palette, find: (name: string) => Object3D) {
  const wheelNode = find("wheel_FR");
  const bakedWheel = wheelNode instanceof Mesh && wheelNode.material.name === "Sports wheel.002_Baked";
  const rollingGeometry = (node: Object3D) =>
    fitWheel(node, bakedWheel ? (node === wheelNode ? 48 : 20) : 0, size, palette);
  const wheel = { node: wheelNode, geometry: rollingGeometry(wheelNode) };
  const calipers = ["caliper_FL", "caliper_FR"].map((name) => {
    const node = source.getObjectByName(name);
    return node ? [{ node, geometry: merge(pieces([node], node), palette) }] : [];
  });
  const shadow = [find("shadow")];
  if (bakedWheel) shadow.push(...runningGearShadow(size));
  const caster = merge(pieces(shadow), null);
  const lod = distantGeometry(source, palette, rollingGeometry);

  let tread: Texture | null = null;
  wheel.node.traverse((node) => {
    if (node instanceof Mesh) tread ??= (node.material as MeshStandardMaterial).normalMap;
  });

  const hubs = ["FL", "FR", "RL", "RR"].map((corner) => find(`wheel_${corner}`).position.clone());

  return { wheel, bakedWheel, calipers, caster, lod, tread, hubs };
}
/** Register every surface, including distant and moving parts, before sizing shader uniforms. */
export function prepareModel(source: Object3D, model: string, size: CarSize) {
  const find = (name: string) => {
    const node = source.getObjectByName(name);
    if (!node) throw new Error(`${model} has no node ${name}`);
    return node;
  };
  const palette = new Palette();
  const paneTable = new Palette();
  // Mods may come without some parts, or with several in one node.
  const present = (names: string[]) =>
    names.map((name) => source.getObjectByName(name)).filter((node) => node !== undefined);
  const fixed = pieces(present(["body", "interior", "light_head", "light_tail", "light_brake", "light_reverse"]));
  const popups = addControls(source, fixed);

  const isPaint = ({ mesh }: Piece) => mesh.material.name === "paint";
  const glass = pieces([find("glass")]);
  const rank = ({ mesh }: Piece) => PANE_ORDER.indexOf(mesh.material.name);
  glass.sort((a, b) => rank(a) - rank(b));

  const painted = fixed.filter(isPaint);
  const body = merge(painted, null);
  const rest = merge(
    fixed.filter((piece) => !isPaint(piece)),
    palette,
  );
  const panes = merge(glass, paneTable);
  palette.diffused = paneTable.names.includes("lens_diffuser");
  palette.roundLamps = palette.names.includes("rx7_garnish");
  const moving = (node: Object3D) => ({ node, geometry: merge(pieces([node], node), palette) });
  const steering = present(["steering_wheel"]).map(moving);
  const needles = NEEDLES.map((name) => present([name]).map(moving));
  return {
    size,
    palette,
    paneTable,
    popups,
    fixed,
    painted,
    body,
    rest,
    panes,
    steering,
    needles,
    ...prepareRunningGear(source, size, palette, find),
  };
}

/** Mount rolling meshes and fixed brake calipers on the four hubs. */
export function mountWheels(
  parts: ReturnType<typeof prepareModel>,
  { rolling, solid, rearTyre, root }: { rolling: Material; solid: Material; rearTyre: number; root: Group },
  add: <T extends Mesh>(mesh: T, receives?: boolean, parent?: Group) => T,
) {
  return new Wheels(
    add(new InstancedMesh(parts.wheel.geometry, rolling, 4), true, root),
    parts.calipers.map((side) => side.map(({ geometry }) => add(new InstancedMesh(geometry, solid, 2)))),
    parts.hubs,
    rearTyre,
  );
}

/** Fit the donor cabin and prepare its seated-only geometry. */
export function buildCockpit({
  cabin,
  cockpit,
  fittings,
  fixed,
  palette,
  solid,
  skin,
  trim,
  windows,
  add,
}: {
  cabin: Object3D;
  cockpit: NonNullable<(typeof cockpits)[string]>;
  fittings: CarFittings;
  fixed: Piece[];
  palette: Palette;
  solid: Material;
  skin: Mesh;
  trim: Mesh;
  windows: Mesh;
  add: (mesh: Mesh) => Mesh;
}) {
  // Exterior meshes contain window blanks and cut-away doors. The uncut cabin is
  // drawn only from the seat, so its lining cannot protrude through the bodywork.
  cabin.updateMatrixWorld(true);
  const interior = pieces([cabin.getObjectByName("interior")!]).filter(
    ({ mesh }) => !cockpit.open || mesh.material.name !== "headliner",
  );
  const wheel = cabin.getObjectByName("steering_wheel")!.position;
  const [x, y, z] = fittings.seat.wheel;
  const width = cockpit.narrow ?? 1;
  const fit = new Matrix4().makeScale(width, 1, 1).setPosition(x - wheel.x * width, y - wheel.y, z - wheel.z);
  for (const part of interior) part.matrix.premultiply(fit);
  interior.push(...pieces([cabinTrim(cockpit, z, y)]));
  for (const part of fixed) if (part.control !== undefined) interior.push(part);
  const inside = add(new Mesh(merge(interior, palette), solid));
  inside.visible = false;
  for (const [name, color] of [
    ["headliner", 0x37383c],
    ["accent", cockpit.accent],
  ] as const) {
    const tint = palette.tint.value[palette.names.indexOf(name)];
    if (tint) {
      const { r, g, b } = new Color(color);
      tint.set(r, g, b, tint.w);
    }
  }
  const nose = [skin, trim].map((mesh) => ({ mesh, count: bonnetRange(mesh.geometry, cockpit) }));
  return { cabin: inside, glass: windows, nose, pose: bonnetPose(cockpit, z, y) };
}

/** Use the same meshes for deformation and rendering; detached parts belong to the rig. */
export function createBodywork(
  parts: ReturnType<typeof prepareModel>,
  materials: { paint: Material; solid: Material; clear: Material; unseen: Material },
  fittings: CarFittings,
  geometries: BufferGeometry[],
) {
  const { body, rest, panes, caster, hubs, palette, paneTable, size } = parts;
  const { paint, solid, clear, unseen } = materials;
  const named = ({ names }: Palette, geometry: BufferGeometry) => {
    const { array } = geometry.attributes.aPart!;
    return (vertex: number) => stuffOf(names[array[vertex * 4]!]!);
  };
  const layers: (Engine.Layer & { material: Material })[] = [
    { geometry: body, stuffOf: () => "skin", material: paint },
    { geometry: rest, stuffOf: named(palette, rest), material: solid },
    { geometry: panes, stuffOf: named(paneTable, panes), material: clear },
    { geometry: caster, stuffOf: null, material: unseen },
  ];
  const [, eyeY, eyeZ] = fittings.eye;
  const half = size.width / 2 - 0.27;
  const keep = {
    wheels: hubs,
    wheelRadius: size.wheelRadius,
    halfWheel: size.wheelWidth / 2,
    cabin: { min: [-half, 0.2, eyeZ - 1.04], max: [half, eyeY + 0.12, eyeZ + 0.95] },
  } as const;
  return new Engine.Bodywork(
    layers.map(({ geometry }) => geometry),
    Engine.drawBlueprint(layers, keep, size.width, size.length),
    groundHeight,
    (geometry, layer) => {
      const mesh = new Mesh(geometry, layers[layer]!.material);
      mesh.castShadow = mesh.receiveShadow = true;
      mesh.frustumCulled = false;
      geometries.push(geometry);
      return mesh;
    },
  );
}
/** Bind steering and gauge meshes in their imported rest poses. */
export function createPivots(add: (mesh: Mesh) => Mesh, solid: Material) {
  const pose = ({ node, geometry }: { node: Object3D; geometry: BufferGeometry }) => {
    const mesh = add(new Mesh(geometry, solid));
    mesh.position.copy(node.position);
    mesh.quaternion.copy(node.quaternion);
    return mesh;
  };
  return (parts: { node: Object3D; geometry: BufferGeometry }[]) =>
    parts.map((part) => {
      const mesh = pose(part);
      return { mesh, rest: mesh.quaternion.clone() };
    });
}
