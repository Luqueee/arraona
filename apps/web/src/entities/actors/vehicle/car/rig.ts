import {
  Box3,
  BufferGeometry,
  type Camera,
  CanvasTexture,
  Color,
  DoubleSide,
  DynamicDrawUsage,
  Euler,
  Group,
  InstancedMesh,
  type Material,
  MathUtils,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  type MeshPhysicalMaterial,
  MeshStandardMaterial,
  type Object3D,
  Quaternion,
  type SpotLight,
  type Texture,
  Vector3,
} from "three";

import * as Engine from "@arraona/engine";
import { type CarSize, type CarState } from "@arraona/shared";
import { drawRadioScreen } from "~/shared/radio";
import { groundHeight } from "~/shared/world";

import {
  dashboardPage,
  DIAL_START,
  MAX_BOOST,
  PAGE,
  type BonnetPose,
  bonnetPose,
  bonnetRange,
  cabinTrim,
  cockpits,
  RearView,
} from "../cabin";
import { flakeTexture, createPaint, NEEDLES, BACKLIGHT, LIT_INK, PANE_ORDER, Palette } from "../materials";
import { addControls, dialSweeps, type Popup } from "./controls";
import { leverTurn, type CarFittings, AXIS_X, AXIS_Z } from "./fittings";
import { type Piece, pieces, merge, stuffOf, configureWheelMaterial, distantGeometry } from "./geometry";
import { headlights, lightBeam, opticalNight } from "./headlights";
import { runningGearShadow, wheelShell } from "./wheel-shell";

/** One driven car. Everything rigid is merged by the way it is drawn; only what turns has a mesh of its own. */
export class CarRig {
  /** The car and what has fallen off it. */
  readonly scene = new Group();
  readonly bodywork: Engine.Bodywork;
  private readonly root = new Group();
  private readonly detail = new Group();
  private readonly cockpit?: { cabin: Mesh; glass: Mesh; pose: BonnetPose; nose: { mesh: Mesh; count: number }[] };
  private readonly distant?: { body: Group; wheel: BufferGeometry; nearWheel: BufferGeometry };
  private readonly flakes = flakeTexture();
  private readonly page: CanvasTexture;
  private readonly palette = new Palette();
  private readonly paneTable = new Palette();
  private readonly popups: Popup[];
  private opening = 0;
  private readonly dialSweeps: number[];
  readonly rear?: RearView;
  private readonly materials: Material[] = [];
  private readonly geometries: BufferGeometry[] = [];
  private readonly wheels: InstancedMesh;
  /** Left, then right; a model may have none. */
  private readonly calipers: InstancedMesh[][];
  /** FL, FR, RL, RR. */
  private readonly hubs: Vector3[];
  private readonly steering: Pivot[];
  /** In the order of NEEDLES; each list is empty when the dashboard lacks that dial. */
  private readonly needles: Pivot[][];
  private readonly turn = new Quaternion();
  private readonly euler = new Euler(0, 0, 0, "YXZ");
  private readonly at = new Vector3();
  private readonly stretch = new Vector3(1, 1, 1);
  private readonly matrix = new Matrix4();
  private readonly before = new Vector3();
  private readonly velocity = new Vector3();
  private readonly beams: SpotLight[];
  private readonly paint: MeshPhysicalMaterial;
  private painted = "";

  /** Fit rolling parts to the wheel radius, adding a shell for baked wheels. */
  private rollingGeometry(node: Object3D, wheelNode: Object3D, size: CarSize, bakedWheel: boolean) {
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
    if (bakedWheel) parts.push(...pieces(wheelShell(size, node === wheelNode ? 48 : 20)));
    return merge(parts, this.palette);
  }

  /** Fit the donor cabin and prepare its seated-only geometry. */
  private buildCockpit({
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
    solid: MeshStandardMaterial;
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

  /** Build the model once; frame updates reuse its meshes, pivots and materials. */
  constructor(
    source: Object3D,
    private readonly fittings: CarFittings,
    model: string,
    size: CarSize,
    remote: boolean,
    cabin?: Object3D,
    cockpit?: (typeof cockpits)[string],
  ) {
    this.page = dashboardPage(fittings);
    const find = (name: string) => {
      const node = source.getObjectByName(name);
      if (!node) throw new Error(`${model} has no node ${name}`);
      return node;
    };
    const { palette, paneTable } = this;
    // Mods may come without some parts, or with several in one node.
    const present = (names: string[]) =>
      names.map((name) => source.getObjectByName(name)).filter((node) => node !== undefined);
    const fixed = pieces(present(["body", "interior", "light_head", "light_tail", "light_brake", "light_reverse"]));
    this.popups = addControls(source, fixed);
    this.dialSweeps = dialSweeps(source);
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
    const moving = (node: Object3D) => ({ node, geometry: merge(pieces([node], node), palette) });
    const steering = present(["steering_wheel"]).map(moving);
    const needles = NEEDLES.map((name) => present([name]).map(moving));
    const wheelNode = find("wheel_FR");
    const bakedWheel = wheelNode instanceof Mesh && wheelNode.material.name === "Sports wheel.002_Baked";
    const rollingGeometry = (node: Object3D) => this.rollingGeometry(node, wheelNode, size, bakedWheel);
    const wheel = { node: wheelNode, geometry: rollingGeometry(wheelNode) };
    const calipers = ["caliper_FL", "caliper_FR"].map((name) => present([name]).map(moving));
    const shadow = [find("shadow")];
    if (bakedWheel) shadow.push(...runningGearShadow(size));
    const caster = merge(pieces(shadow), null);
    const lod = distantGeometry(source, palette, rollingGeometry);

    // The tables are complete, so the shaders can be sized to them.
    let tread: Texture | null = null;
    wheel.node.traverse((node) => {
      if (node instanceof Mesh) tread ??= (node.material as MeshStandardMaterial).normalMap;
    });
    this.paint = createPaint(this.flakes, palette.moves, model, painted);
    const mirrors = palette.names.includes("mirror") || !!cabin;
    if (!remote) this.rear = new RearView(this.root, size, fittings.eye, mirrors);
    const solid = palette.solid(this.page, null, mirrors ? this.rear : undefined);
    const rolling = palette.solid(this.page, tread);
    configureWheelMaterial(rolling, bakedWheel, wheel.geometry, lod?.wheel);
    const clear = paneTable.panes(this.rear);
    // Only the shadow maps ever see it.
    const unseen = new MeshBasicMaterial({ colorWrite: false, depthWrite: false, side: DoubleSide });
    this.materials.push(this.paint, solid, rolling, clear, unseen);

    this.root.add(this.detail);
    const add = <T extends Mesh>(mesh: T, receives = true, parent = this.detail) => {
      mesh.receiveShadow = receives;
      this.geometries.push(mesh.geometry);
      parent.add(mesh);
      return mesh;
    };
    if (lod) {
      const group = new Group();
      group.visible = false;
      this.root.add(group);
      add(new Mesh(lod.paint, this.paint), true, group);
      add(new Mesh(lod.trim, solid), true, group);
      this.geometries.push(lod.wheel);
      this.distant = { body: group, wheel: lod.wheel, nearWheel: wheel.geometry };
    }
    const skin = add(new Mesh(body, this.paint));
    const trim = add(new Mesh(rest, solid));
    const windows = add(new Mesh(panes, clear), false);
    if (cabin && cockpit)
      this.cockpit = this.buildCockpit({ cabin, cockpit, fittings, fixed, palette, solid, skin, trim, windows, add });
    add(new Mesh(caster, unseen), false, this.root).castShadow = true;
    this.scene.add(this.root);
    const pose = ({ node, geometry }: { node: Object3D; geometry: BufferGeometry }) => {
      const mesh = add(new Mesh(geometry, solid));
      mesh.position.copy(node.position);
      mesh.quaternion.copy(node.quaternion);
      return mesh;
    };
    const pivot = (parts: { node: Object3D; geometry: BufferGeometry }[]): Pivot[] =>
      parts.map((part) => {
        const mesh = pose(part);
        return { mesh, rest: mesh.quaternion.clone() };
      });
    this.steering = pivot(steering);
    this.needles = needles.map(pivot);

    this.hubs = ["FL", "FR", "RL", "RR"].map((corner) => find(`wheel_${corner}`).position.clone());
    this.wheels = add(new InstancedMesh(wheel.geometry, rolling, 4), true, this.root);
    this.calipers = calipers.map((side) => side.map(({ geometry }) => add(new InstancedMesh(geometry, solid, 2))));
    for (const mesh of [this.wheels, ...this.calipers.flat()]) {
      mesh.instanceMatrix.setUsage(DynamicDrawUsage);
      // Its bounds are taken before the wheels are in place.
      mesh.frustumCulled = false;
    }

    const named = ({ names }: Palette, geometry: BufferGeometry) => {
      const { array } = geometry.attributes.aPart!;
      return (vertex: number) => stuffOf(names[array[vertex * 4]!]!);
    };
    const layers: (Engine.Layer & { material: Material })[] = [
      { geometry: body, stuffOf: () => "skin", material: this.paint },
      { geometry: rest, stuffOf: named(palette, rest), material: solid },
      { geometry: panes, stuffOf: named(paneTable, panes), material: clear },
      { geometry: caster, stuffOf: null, material: unseen },
    ];
    const [, eyeY, eyeZ] = fittings.eye;
    const half = size.width / 2 - 0.27;
    const keep = {
      wheels: this.hubs,
      wheelRadius: size.wheelRadius,
      halfWheel: size.wheelWidth / 2,
      cabin: { min: [-half, 0.2, eyeZ - 1.04], max: [half, eyeY + 0.12, eyeZ + 0.95] },
    } as const;
    this.bodywork = new Engine.Bodywork(
      layers.map(({ geometry }) => geometry),
      Engine.drawBlueprint(layers, keep, size.width, size.length),
      groundHeight,
      (geometry, layer) => {
        const mesh = new Mesh(geometry, layers[layer]!.material);
        mesh.castShadow = mesh.receiveShadow = true;
        mesh.frustumCulled = false;
        this.geometries.push(geometry);
        return mesh;
      },
    );
    this.scene.add(this.bodywork.fallen);

    this.beams = headlights(this.root, fittings.lamp);
  }

  /** Paints the station again; call it whenever that changes. */
  showRadio() {
    const g = (this.page.image as HTMLCanvasElement).getContext("2d")!;
    const [x, y] = PAGE.screen!;
    g.save();
    g.translate(x, y);
    drawRadioScreen(g);
    g.restore();
    this.page.needsUpdate = true;
  }

  /** Turns the vertices of one of CONTROLS about its pivot by `turn`. */
  private move(control: number, pivot: Vector3) {
    const { turn, at, matrix } = this;
    matrix.makeRotationFromQuaternion(turn);
    at.copy(pivot).applyMatrix4(matrix).negate().add(pivot);
    this.palette.moves.value[control]!.copy(matrix).setPosition(at);
  }

  /** Rotate pivots from their rest orientation by an angle in radians. */
  private spin(pivots: Pivot[], angle: number) {
    this.turn.setFromAxisAngle(AXIS_Z, angle);
    for (const { mesh, rest } of pivots) mesh.quaternion.multiplyQuaternions(rest, this.turn);
  }

  /** Point a dial at a clamped fraction of its full scale. */
  private point(dial: number, share: number) {
    this.spin(this.needles[dial]!, DIAL_START - this.dialSweeps[dial]! * MathUtils.clamp(share, 0, 1));
  }

  /** Switch between seated and exterior geometry according to camera position. */
  private updateCockpit(camera: Camera) {
    if (!this.cockpit) return;
    const { cabin, glass, nose, pose } = this.cockpit;
    const [x, y, z] = this.fittings.eye;
    this.at.copy(camera.position).applyMatrix4(this.matrix);
    const seated = (this.at.x - x) ** 2 + (this.at.y - y) ** 2 + (this.at.z - z) ** 2 < 0.08 ** 2;
    if (cabin.visible === seated) return;
    cabin.visible = seated;
    glass.visible = this.wheels.visible = !seated;
    for (const side of this.calipers) for (const mesh of side) mesh.visible = !seated;
    for (const { mesh, count } of nose) {
      if (seated) mesh.position.copy(pose.position);
      else mesh.position.set(0, 0, 0);
      mesh.rotation.x = seated ? pose.rake : 0;
      mesh.geometry.setDrawRange(0, seated ? count : Infinity);
    }
  }

  /** Apply lever and pedal poses from the current input state. */
  private updateControls(state: CarState) {
    const { lever, pedals } = this.fittings;
    const { turn } = this;
    if (lever) {
      leverTurn(lever, state.shift, turn);
      this.move(0, lever.pivot);
      this.move(1, lever.pivot);
    }
    if (pedals) {
      const { clutch, brake, throttle } = pedals;
      turn.setFromAxisAngle(AXIS_X, clutch.travel * state.shift.clutch);
      this.move(2, clutch.pivot);
      turn.setFromAxisAngle(AXIS_X, brake.travel * state.brake);
      this.move(3, brake.pivot);
      turn.setFromAxisAngle(AXIS_X, throttle.travel * state.throttle);
      this.move(4, throttle.pivot);
    }
  }

  /** Select distant geometry with hysteresis while retaining damaged panels. */
  private updateLod(camera: Camera) {
    const { bodywork, before } = this;
    // Keep deformed panels even at distance. Hysteresis prevents flicker as the camera moves.
    const lod = this.distant;
    if (lod) {
      const far =
        !bodywork.damaged && camera.position.distanceToSquared(before) > (lod.body.visible ? 32 * 32 : 40 * 40);
      if (far !== lod.body.visible) {
        this.detail.visible = !far;
        lod.body.visible = far;
        this.wheels.geometry = far ? lod.wheel : lod.nearWheel;
      }
    }
  }

  /** Update beam intensity without changing the number of scene lights. */
  private updateBeams(lit: boolean) {
    const { bodywork } = this;
    // Dimmed to zero rather than hidden: changing the light count would recompile every material.
    for (let i = 0; i < 2; i++) {
      const side = i === 0 ? -1 : 1;
      const out = lit && bodywork.damaged && bodywork.dark((x, z) => z < 0 && x * side > 0.2);
      lightBeam(this.beams[i]!, lit && !out);
    }
  }

  /** Change paint colour only when the selected colour changes. */
  private updatePaint(paint: string) {
    if (paint !== this.painted) {
      this.painted = paint;
      this.paint.color.set(paint);
    }
  }

  /** Adjust instrument illumination for the current headlight state. */
  private updateInstrumentLights(lit: boolean) {
    for (const name of LIT_INK) this.palette.light(name, lit ? 0.9 : 0.35);
    this.palette.light("needle", lit ? 1 : 0.5);
    this.palette.backlight.value = lit ? BACKLIGHT : 0;
  }

  private beamIntensity(lit: boolean, dt: number) {
    if (!this.popups.length) return lit ? 18 : 0;
    if (this.opening !== Number(lit)) {
      this.opening = MathUtils.clamp(this.opening + (lit ? 1 : -1) * dt * 2.5, 0, 1);
      const progress = MathUtils.smoothstep(this.opening, 0, 1);
      for (const { control, pivot, open } of this.popups) {
        this.turn.identity().slerp(open, progress);
        this.move(control, pivot);
      }
    }
    return lit ? 6 * this.opening : 0;
  }

  /** Synchronize lamp emission and beams with the vehicle state. */
  private updateLights(state: CarState, dt: number) {
    const { palette } = this;
    const lit = state.headlights;
    palette.optics.value = lit ? opticalNight() : state.brake > 0.02 ? -opticalNight() : 0;
    palette.light("lamp_head", lit ? 5 : 1.2);
    palette.light("lamp_beam", this.beamIntensity(lit, dt));
    palette.light("lamp_tail", lit ? 1.4 : 0.1);
    palette.light("lamp_brake", state.brake > 0.02 ? 3.5 : lit ? 0.4 : 0);
    palette.light("lamp_reverse", state.gear < 0 ? 4 : 0);
    this.updateInstrumentLights(lit);
    this.updateBeams(lit);
  }

  /** @param hits what the car has run into since the last frame. */
  update(state: CarState, hits: Engine.HitLog, dt: number, camera: Camera) {
    const { fittings, euler, turn, at, stretch, matrix, root, bodywork, before, velocity } = this;
    velocity.copy(before);
    before.fromArray(state.position);
    velocity.sub(before).divideScalar(-Math.max(dt, 0.001));
    // Set down somewhere else, not driven there.
    if (velocity.lengthSq() > 1e4) velocity.set(0, 0, 0);
    root.position.copy(before);
    root.quaternion.fromArray(state.quaternion);
    root.updateMatrix();
    matrix.copy(root.matrix).invert();
    this.updateCockpit(camera);
    hits.drain((note) => bodywork.knock(Engine.inCarFrame(note, matrix)));
    bodywork.update(dt, root.matrix, velocity);
    this.updateLod(camera);
    for (let i = 0; i < 4; i++) {
      const { drop, spin, steer } = state.wheels[i]!;
      const left = i % 2 === 0;
      const hub = this.hubs[i]!;
      at.set(hub.x, hub.y - drop, hub.z);
      stretch.set(1, 1, 1);
      matrix.compose(at, turn.setFromEuler(euler.set(0, steer, 0)), stretch);
      for (const mesh of this.calipers[left ? 0 : 1]!) mesh.setMatrixAt(i >> 1, matrix);
      if (i > 1) stretch.x = fittings.rearTyre;
      // The model faces -z, so rolling forward turns about -x. A left wheel is a right one turned half way round.
      const roll = spin % (Math.PI * 2);
      this.wheels.setMatrixAt(
        i,
        matrix.compose(
          at,
          turn.setFromEuler(euler.set(left ? roll : -roll, left ? steer + Math.PI : steer, 0)),
          stretch,
        ),
      );
    }
    this.wheels.instanceMatrix.needsUpdate = true;
    for (const side of this.calipers) for (const mesh of side) mesh.instanceMatrix.needsUpdate = true;
    this.spin(this.steering, state.wheels[0]!.steer * fittings.seat.ratio);
    this.point(0, (Math.abs(state.speed) * 3.6) / fittings.maxKmh);
    this.point(1, state.rpm / fittings.maxRpm);
    this.point(2, state.boost / MAX_BOOST);
    this.updateControls(state);

    this.updatePaint(state.paint);
    this.updateLights(state, dt);
  }

  /** Release geometries, materials, textures, and lights owned by this rig. */
  dispose() {
    for (const geometry of this.geometries) geometry.dispose();
    for (const material of this.materials) {
      if (material instanceof MeshStandardMaterial) material.normalMap?.dispose();
      material.dispose();
    }
    this.page.dispose();
    this.rear?.dispose();
    for (const mesh of [this.wheels, ...this.calipers.flat()]) mesh.dispose();
    for (const beam of this.beams) beam.dispose();
  }
}

/** Something that turns about its own z axis from where the model left it. */
interface Pivot {
  mesh: Object3D;
  rest: Quaternion;
}
