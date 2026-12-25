import { Matrix4, Vector3 } from "three";

import { ATLAS_SIZE, makeAtlas } from "./atlas";
import type { Finish, Part, Point, Vehicle } from "./model";
import type { Kn5File, Kn5Material, Kn5Node } from "./parse";
import type { Settings } from "./settings";
const panes = new Set(["glass", "glass_inside", "lens_clear", "lens_red"]);
const dark: Finish = { name: "kn5_trim", color: [0.025, 0.025, 0.025], roughness: 0.65, metalness: 0, textured: false };

function surfaceName(m: Kn5Material) {
  if (/carpaint/i.test(m.shader) || /^(body|paint|carpaint)$/i.test(m.name)) return "paint";
  if (m.shader === "ksWindscreen") return "glass_inside";
  if (/^(windows?|glass)$/i.test(m.name)) return "glass";
  return `kn5_${m.name}`;
}

type MaterialRule = NonNullable<Settings["materials"]>[string] | undefined;

function surfaceImage(m: Kn5Material, name: string, rule: MaterialRule, source: Kn5File) {
  return !panes.has(name) &&
    (name !== "paint" || rule?.texture === true) &&
    rule?.texture !== false &&
    m.diffuse !== "null.dds" &&
    source.textures.has(m.diffuse)
    ? m.diffuse
    : "";
}

function surfaceFinish(name: string, image: string, rule: MaterialRule) {
  const tint = rule?.color ?? (image ? 1 : panes.has(name) ? 0.35 : 0.08);
  const color: Point = typeof tint === "number" ? [tint, tint, tint] : tint;
  return {
    name,
    color,
    metalness: rule?.metalness ?? 0,
    roughness: rule?.roughness ?? 0.65,
    textured: !!image,
  };
}

function surface(m: Kn5Material, config: Settings, source: Kn5File) {
  const rule = config.materials?.[m.name];
  if (rule === null || m.shader === "ksBrokenGlass" || /blur/i.test(m.name)) return null;
  const name = rule?.name || surfaceName(m);
  const image = surfaceImage(m, name, rule, source);
  return { finish: surfaceFinish(name, image, rule), image };
}

function position(node: Kn5Node) {
  return new Vector3().setFromMatrixPosition(node.world);
}

function wheelFloor(source: Kn5File) {
  const v = new Vector3();
  let floor = Infinity;
  for (const n of source.nodes) {
    if (!n.active || !n.mesh || !n.path.includes("/WHEEL_RF/") || /blur/i.test(n.path)) continue;
    const p = n.mesh.positions;
    for (let i = 0; i < p.length; i += 3) floor = Math.min(floor, v.fromArray(p, i).applyMatrix4(n.world).y);
  }
  return floor;
}

function extraPoints(points: Record<string, Point>, config: Settings, nodes: Map<string, Kn5Node>, frame: Matrix4) {
  if (config.shifter) {
    points.gear_lever = config.shifter.pivot;
    points.gear_knob = config.shifter.knob;
  }
  if (config.lamp) points.lamp = config.lamp;
  for (const name of Object.keys(config.popups ?? {})) {
    const node = nodes.get(name);
    if (!node) throw new Error(`Missing KN5 headlight pivot: ${name}`);
    points[name] = position(node).applyMatrix4(frame).toArray();
  }
  config.exhausts?.forEach((p, i) => {
    points[`exhaust_${i}`] = p;
  });
  for (const dial of ["speed", "rpm"]) {
    const node = nodes.get(`ARROW_${dial.toUpperCase()}`);
    if (node) points[`needle_${dial}`] = position(node).applyMatrix4(frame).toArray();
  }
}

// A dial may contain a nested transform with the same name as its rotation pivot.
function outerTransforms(source: Kn5File) {
  const nodes = new Map<string, Kn5Node>();
  for (const n of source.nodes) {
    if (!n.mesh && n.active && !nodes.has(n.name)) nodes.set(n.name, n);
  }
  return nodes;
}

/** KN5 uses metres, +Z forward and +X left. The suspension expects a ground
 * origin half way between axles; hub heights need not equal tyre radii. */
function fittings(source: Kn5File, config: Settings) {
  const nodes = outerTransforms(source);
  const hub = (corner: string) => {
    const node = nodes.get(`WHEEL_${corner}`);
    if (!node) throw new Error(`Missing KN5 wheel ${corner}`);
    return position(node);
  };
  const rf = hub("RF"),
    lf = hub("LF"),
    rr = hub("RR"),
    lr = hub("LR");
  const centre = rf.clone().add(lf).add(rr).add(lr).multiplyScalar(0.25);
  const floor = wheelFloor(source);
  if (!Number.isFinite(floor) || floor >= rf.y) throw new Error("Invalid KN5 front wheel");
  const frame = new Matrix4().makeScale(-1, 1, -1).setPosition(centre.x, -floor, centre.z);
  const at = (p: Vector3): Point => p.applyMatrix4(frame).toArray();
  const points: Record<string, Point> = { wheel_FR: at(rf), wheel_FL: at(lf), wheel_RR: at(rr), wheel_RL: at(lr) };
  const steering = nodes.get("STEER_HR");
  if (!steering) throw new Error("Missing KN5 STEER_HR");
  const axis = new Vector3(0, 0, -1).transformDirection(steering.world).transformDirection(frame);
  const tilt = Math.atan2(axis.y, axis.z);
  const wheel = config.steering ?? at(position(steering));
  points.steering_wheel = wheel;
  points.driver_eye = config.eye ?? [wheel[0], wheel[1] + 0.285, wheel[2] + 0.435];
  points.driver_hip = config.hip ?? [wheel[0], wheel[1] - 0.385, wheel[2] + 0.415];
  points.bonnet_eye = config.bonnet ?? [0, wheel[1] + 0.15, points.wheel_FR![2] + 0.2];
  extraPoints(points, config, nodes, frame);
  return { points, tilt, frame };
}

function groupFor(path: string, material: string, far: boolean) {
  if (/\/(WHEEL|DISC)_[LR][FR]\//.test(path) && !/caliper/i.test(material)) {
    if (!/\/(WHEEL|DISC)_RF\//.test(path)) return null;
    return far ? "distant_wheel" : "wheel_FR";
  }
  if (far) return "distant";
  if (path.includes("/STEER_HR/")) return "steering_wheel";
  if (path.includes("/ARROW_SPEED/")) return "needle_speed";
  if (path.includes("/ARROW_RPM/")) return "needle_rpm";
  return path.includes("/COCKPIT_HR/") ? "interior" : "body";
}

type Mode = "near" | "far" | "shadow";
type Collection = {
  source: Kn5File;
  config: Settings;
  points: Record<string, Point>;
  tilt: number;
  frame: Matrix4;
  parts: Part[];
  slots: Map<string, number>;
  mapped: Map<Part, number>;
};

function collection(source: Kn5File, config: Settings): Collection {
  return {
    source,
    config,
    ...fittings(source, config),
    parts: [],
    slots: new Map<string, number>(),
    mapped: new Map<Part, number>(),
  };
}

function alignNeedle(matrix: Matrix4, group: string, dials: Settings["dials"]) {
  const offset = group === "needle_speed" ? dials?.speedOffset : dials?.rpmOffset;
  // Undo the dial's tilt before spinning; the parent restores it after rotation.
  if (dials?.tilt) matrix.premultiply(new Matrix4().makeRotationX((-dials.tilt * Math.PI) / 180));
  matrix.premultiply(new Matrix4().makeRotationZ((((offset ?? 0) - 130) * Math.PI) / 180));
}

function partMatrix(node: Kn5Node, group: string, context: Collection) {
  const { frame, points, tilt } = context;
  const matrix = new Matrix4().multiplyMatrices(frame, node.world);
  const pivot = points[group === "distant_wheel" ? "wheel_FR" : group];
  if (pivot) {
    matrix.elements[12] -= pivot[0];
    matrix.elements[13] -= pivot[1];
    matrix.elements[14] -= pivot[2];
    // KN5 needles already rest at zero; CarRig starts at +130 degrees.
    if (group === "steering_wheel") matrix.premultiply(new Matrix4().makeRotationX(tilt));
    if (group.startsWith("needle_")) alignNeedle(matrix, group, context.config.dials);
  }
  return matrix;
}

function meshGroup(node: Kn5Node, material: { name: string; pane: boolean }, mode: Mode, config: Settings) {
  if (mode === "shadow") return { group: "shadow" };
  if (mode === "near") {
    if (config.shifter?.meshes.includes(node.name)) return { group: "gear_lever", shifter: config.shifter };
    const popup = config.popups && node.path.match(/\/(LIGHT_[LR])\//)?.[1];
    if (popup) return { group: popup };
    if (material.pane) return { group: "glass" };
  }
  return { group: groupFor(node.path, material.name, mode === "far") };
}

function usableMesh(node: Kn5Node) {
  return (
    node.active &&
    node.mesh &&
    node.mesh.indices.length &&
    !/\/(RIM_BLUR|COCKPIT_LR\/|DAMAGE_GLASS|CINTURE_ON\/)/i.test(node.path)
  );
}

function registerPart(part: Part, image: string, context: Collection) {
  context.parts.push(part);
  if (!part.finish.textured) return;
  if (!context.slots.has(image)) context.slots.set(image, context.slots.size);
  context.mapped.set(part, context.slots.get(image)!);
}

function collect(file: Kn5File, mode: Mode, context: Collection) {
  const { source, config } = context;
  const surfaces = file.materials.map((m) => surface(m, config, source));
  for (const node of file.nodes) {
    const { mesh } = node;
    if (!mesh || !usableMesh(node)) continue;
    const info = surfaces[mesh.material];
    if (!info) continue;
    const pane = panes.has(info.finish.name);
    const { group, shifter } = meshGroup(node, { name: file.materials[mesh.material]!.name, pane }, mode, config);
    if (!group) continue;
    const matrix = partMatrix(node, group, context);
    const finish = mode === "shadow" || (mode === "far" && pane) ? dark : info.finish;
    const part: Part = { group, matrix: matrix.toArray(), mesh, finish };
    if (shifter) part.flexHeight = shifter.rigidAbove - shifter.pivot[1];
    registerPart(part, info.image, context);
  }
}

function mapUvs(tiles: Awaited<ReturnType<typeof makeAtlas>>["tiles"], mapped: Map<Part, number>) {
  for (const [part, slot] of mapped) {
    const { uv } = part.mesh;
    const { x, y, width, height } = tiles[slot]!;
    // AC exports commonly use [-1,0] for V. Shift the whole island, not
    // individual vertices: wrapping the upper endpoint would invert seams.
    let u = 0,
      v = 0;
    for (let i = 0; i < uv.length; i += 2) {
      u += uv[i]!;
      v += uv[i + 1]!;
    }
    u = Math.floor((u * 2) / uv.length);
    v = Math.floor((v * 2) / uv.length);
    for (let i = 0; i < uv.length; i += 2) {
      uv[i] = (x + Math.min(1, Math.max(0, uv[i]! - u)) * width) / ATLAS_SIZE;
      uv[i + 1] = (y + Math.min(1, Math.max(0, uv[i + 1]! - v)) * height) / ATLAS_SIZE;
    }
  }
}

export async function assemble(
  source: Kn5File,
  config: Settings,
  lod?: Kn5File,
  shadow = lod ?? source,
): Promise<Vehicle> {
  const context = collection(source, config);
  const { points, tilt, parts, slots, mapped } = context;
  collect(source, "near", context);
  if (lod) collect(lod, "far", context);
  collect(shadow, "shadow", context);
  for (const group of ["body", "steering_wheel", "wheel_FR"])
    if (!parts.some((p) => p.group === group)) throw new Error(`Missing KN5 geometry: ${group}`);
  if (config.shifter && !parts.some((part) => part.group === "gear_lever"))
    throw new Error("Missing KN5 shifter geometry");
  const vehicle: Vehicle = { parts, points, tilt, dials: config.dials, popups: config.popups };
  if (!slots.size) return vehicle;
  const { atlas, tiles } = await makeAtlas(source.textures, [...slots.keys()], config.dials?.maskedTexture);
  mapUvs(tiles, mapped);
  vehicle.atlas = atlas;
  return vehicle;
}
