import {
  BufferGeometry,
  type Camera,
  CanvasTexture,
  DoubleSide,
  Group,
  InstancedMesh,
  type Material,
  MathUtils,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  type Object3D,
  Quaternion,
  type SpotLight,
  Vector3,
} from "three";
import type { MeshPhysicalNodeMaterial } from "three/webgpu";

import * as Engine from "@arraona/engine";
import { type CarSize, type CarState } from "@arraona/shared";
import { drawRadioScreen } from "~/shared/radio";

import { dashboardPage, DIAL_START, MAX_BOOST, PAGE, type BonnetPose, cockpits, RearView } from "../cabin";
import { flakeTexture, createPaint, type Palette } from "../materials";
import { Wheels } from "../running-gear";
import { createPivots, prepareModel, buildCockpit, createBodywork } from "./assembly";
import { dialSweeps, type Popup } from "./controls";
import { leverTurn, type CarFittings, AXIS_X, AXIS_Z } from "./fittings";
import { configureWheelMaterial } from "./geometry";
import { headlights, updateLights } from "./headlights";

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
  private readonly palette: Palette;
  private readonly popups: Popup[];
  private opening = 0;
  private readonly dialSweeps: number[];
  readonly rear?: RearView;
  private readonly materials: Material[] = [];
  private readonly geometries: BufferGeometry[] = [];
  private readonly wheels: Wheels;
  private readonly steering: Pivot[];
  /** In the order of NEEDLES; each list is empty when the dashboard lacks that dial. */
  private readonly needles: Pivot[][];
  private readonly turn = new Quaternion();
  private readonly at = new Vector3();
  private readonly matrix = new Matrix4();
  private readonly before = new Vector3();
  private readonly velocity = new Vector3();
  private readonly lights: { palette: Palette; beams: SpotLight[]; bodywork: Engine.Bodywork };
  private readonly paint: MeshPhysicalNodeMaterial;
  private painted = "";

  /** Keep the distant shell hidden until camera distance crosses the LOD threshold. */
  private mountDistant(
    { lod, wheel }: ReturnType<typeof prepareModel>,
    solid: Material,
    add: (mesh: Mesh, receives: boolean, parent: Group) => Mesh,
  ) {
    if (lod) {
      const group = new Group();
      group.visible = false;
      this.root.add(group);
      add(new Mesh(lod.paint, this.paint), true, group);
      add(new Mesh(lod.trim, solid), true, group);
      this.geometries.push(lod.wheel);
      return { body: group, wheel: lod.wheel, nearWheel: wheel.geometry };
    }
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
    const parts = prepareModel(source, model, size);
    const { palette, paneTable, wheel, lod } = parts;
    this.palette = palette;
    this.popups = parts.popups;
    this.dialSweeps = dialSweeps(source);
    this.paint = createPaint(this.flakes, palette.moves, model, parts.painted);
    const mirrors = palette.names.includes("mirror") || !!cabin;
    if (!remote) this.rear = new RearView(this.root, size, fittings.eye, mirrors);
    const solid = palette.solid(this.page, null, mirrors ? this.rear : undefined);
    const rolling = palette.solid(this.page, parts.tread);
    configureWheelMaterial(rolling, parts.bakedWheel, wheel.geometry, lod?.wheel);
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
    this.distant = this.mountDistant(parts, solid, add);
    const skin = add(new Mesh(parts.body, this.paint));
    const trim = add(new Mesh(parts.rest, solid));
    const windows = add(new Mesh(parts.panes, clear), false);
    if (cabin && cockpit)
      this.cockpit = buildCockpit({
        cabin,
        cockpit,
        fittings,
        fixed: parts.fixed,
        palette,
        solid,
        skin,
        trim,
        windows,
        add,
      });
    add(new Mesh(parts.caster, unseen), false, this.root).castShadow = true;
    this.scene.add(this.root);
    const pivot = createPivots(add, solid);
    this.steering = pivot(parts.steering);
    this.needles = parts.needles.map(pivot);

    this.wheels = new Wheels(
      add(new InstancedMesh(wheel.geometry, rolling, 4), true, this.root),
      parts.calipers.map((side) => side.map(({ geometry }) => add(new InstancedMesh(geometry, solid, 2)))),
      parts.hubs,
      fittings.rearTyre,
    );

    this.bodywork = createBodywork(parts, { paint: this.paint, solid, clear, unseen }, fittings, this.geometries);
    this.scene.add(this.bodywork.fallen);

    this.lights = { palette, beams: headlights(this.root, fittings.lamp), bodywork: this.bodywork };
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
        this.wheels.mesh.geometry = far ? lod.wheel : lod.nearWheel;
      }
    }
  }

  /** Change paint colour only when the selected colour changes. */
  private updatePaint(paint: string) {
    if (paint !== this.painted) {
      this.painted = paint;
      this.paint.color.set(paint);
    }
  }

  /** Advance retractable lamp pivots and return lens emission for this frame. */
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

  /** @param hits what the car has run into since the last frame. */
  update(state: CarState, hits: Engine.HitLog, dt: number, camera: Camera) {
    const { fittings, matrix, root, bodywork, before, velocity } = this;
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
    this.wheels.update(state);
    this.spin(this.steering, state.wheels[0]!.steer * fittings.seat.ratio);
    this.point(0, (Math.abs(state.speed) * 3.6) / fittings.maxKmh);
    this.point(1, state.rpm / fittings.maxRpm);
    this.point(2, state.boost / MAX_BOOST);
    this.updateControls(state);

    this.updatePaint(state.paint);
    updateLights(this.lights, state, this.beamIntensity(state.headlights, dt));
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
    this.wheels.dispose();
    for (const beam of this.lights.beams) beam.dispose();
  }
}

/** Something that turns about its own z axis from where the model left it. */
interface Pivot {
  mesh: Object3D;
  rest: Quaternion;
}
