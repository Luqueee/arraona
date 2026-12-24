import { useFrame, useLoader } from "@react-three/fiber";
import { useDeferredValue, useEffect, useLayoutEffect, useMemo, useState } from "react";
import { type AnimationAction, type Bone, MathUtils, Vector3 } from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import type { CarState, PersonState } from "../contracts";
import type { Bystander } from "../player/physics/pedestrianImpact";
import { useGame } from "../state";
import { type CarFittings, usePlayerFittings } from "../vehicle/CarVisual";
import { Driving } from "./driving";
import { type ClipName, Figure, setWeight } from "./figure";
import { modelOf } from "./people";
import { modelInUse } from "./surfaces";

/** Below this the walk is mixed with the idle clip. */
const FULL_WALK = 0.6;
const RUN_FROM = 2.1;
const RUN_UNTIL = 3.3;

const { clamp, damp, lerp, smoothstep } = MathUtils;
const point = new Vector3();
const wrap = (angle: number) => Math.atan2(Math.sin(angle), Math.cos(angle));

/** A figure cannot be used again once disposed, so every mount makes its own: strict mode mounts everything twice. */
function useFigure(clips: ClipName[], person?: string): Figure | null {
  const chosen = useGame((game) => game.personId);
  // Whoever was there stays until the next one has loaded.
  const model = modelOf(useDeferredValue(person ?? chosen));
  const gltf = useLoader(GLTFLoader, model);
  const [figure, setFigure] = useState<Figure | null>(null);
  useEffect(() => {
    // The list of clips is a constant of the calling component.
    const created = new Figure(gltf, clips);
    setFigure(created);
    return () => {
      created.dispose();
      // A preview, pedestrian or strict-mode remount may still need the same loader entry.
      queueMicrotask(() => {
        if (!modelInUse(gltf) && modelOf(useGame.getState().personId) !== model) useLoader.clear(GLTFLoader, model);
      });
    };
  }, [gltf, model]);
  return figure;
}

/** Walks, runs and falls. Cadence follows ground speed, so planted feet stay planted. */
class Locomotion {
  private phase = 0;
  private speed = 0;
  private air = 0;
  private heading = 0;
  private lean = 0;
  private turnRate = 0;
  private fresh = true;
  private readonly walkStride: number;
  private readonly runStride: number;
  private readonly idle: AnimationAction;
  private readonly walk: AnimationAction;
  private readonly run: AnimationAction;
  private readonly airborne: AnimationAction;
  private readonly walkDuration: number;
  private readonly runDuration: number;
  private readonly soles: { bone: Bone; point: Vector3; behind: number }[];
  /** Measured over nominal ground covered per cycle: mixed clips do not add up exactly. */
  private grip = 1;

  constructor(private readonly figure: Figure) {
    this.idle = figure.action("idle");
    this.walk = figure.action("walk");
    this.run = figure.action("run");
    this.airborne = figure.action("air");
    this.walkDuration = this.walk.getClip().duration;
    this.runDuration = this.run.getClip().duration;
    this.soles = (["l", "r"] as const).flatMap((side) => {
      const bone = figure.bone(`foot_${side}`);
      const { sole } = figure.build;
      const x = side === "l" ? -sole.x : sole.x;
      return [sole.heel, sole.ball].map(({ y, z }) => ({ bone, point: figure.attach(bone, x, y, z), behind: 0 }));
    });
    this.walkStride = figure.build.walkSpeed * this.walkDuration;
    this.runStride = figure.build.runSpeed * this.runDuration;
    this.walk.timeScale = 0;
    this.run.timeScale = 0;
  }

  update(state: Bystander & { culled?: boolean }, dt: number) {
    const { root, mixer } = this.figure;
    root.visible = state.visible && !state.culled;
    if (!root.visible) {
      this.fresh = true;
      return;
    }
    if (this.fresh) {
      this.fresh = false;
      this.heading = state.heading;
      this.speed = state.speed;
      this.turnRate = this.lean = 0;
    }
    this.speed = damp(this.speed, state.speed, 14, dt);
    this.air = damp(this.air, state.gait === "air" ? 1 : 0, 11, dt);

    const before = this.heading;
    this.heading += wrap(state.heading - this.heading) * (1 - Math.exp(-13 * dt));
    if (dt > 0) this.turnRate = damp(this.turnRate, (this.heading - before) / dt, 7, dt);
    const lean = clamp(Math.atan((this.speed * this.turnRate) / 9.8) * 0.55, -0.2, 0.2) * (1 - this.air);
    this.lean = damp(this.lean, lean, 8, dt);

    const moving = Math.min(1, Math.sqrt(this.speed / FULL_WALK));
    const running = smoothstep(this.speed, RUN_FROM, RUN_UNTIL);
    const stride = moving * lerp(this.walkStride, this.runStride, running);
    const advance = moving > 0.02 ? (this.speed * dt) / (stride * this.grip) : 0;
    this.phase = (this.phase + advance) % 1;
    const ground = 1 - this.air;
    // Both clips start at mid-stance of the left foot, so one phase drives them.
    this.walk.time = this.phase * this.walkDuration;
    this.run.time = this.phase * this.runDuration;
    setWeight(this.idle, (1 - moving) * ground);
    setWeight(this.walk, moving * (1 - running) * ground);
    setWeight(this.run, moving * running * ground);
    setWeight(this.airborne, this.air);
    mixer.update(dt);

    root.position.fromArray(state.position);
    if (state.tumble) {
      root.quaternion.fromArray(state.tumble);
      return;
    }
    root.rotation.set(0, this.heading, this.lean, "YXZ");
    if (this.air > 0.5) return;
    // Mixed poses bend the legs differently: put the lower foot back on the ground, but let a run take off.
    root.updateMatrixWorld(true);
    let low = Infinity;
    let travel = 0;
    const sinHeading = Math.sin(this.heading);
    const cosHeading = Math.cos(this.heading);
    for (const sole of this.soles) {
      point.copy(sole.point).applyMatrix4(sole.bone.matrixWorld).sub(root.position);
      const behind = point.x * sinHeading + point.z * cosHeading;
      if (point.y < low) {
        low = point.y;
        travel = behind - sole.behind;
      }
      sole.behind = behind;
    }
    root.position.y -= (low < 0 ? low : low * (1 - running)) * ground;
    // The planted foot tells how far a cycle really carries the body; the cadence adapts to it.
    const planted = low < 0.01 && advance > 1e-4 && travel > 0;
    if (moving === 1 && running % 1 === 0) this.grip = 1;
    else if (planted) this.grip = damp(this.grip, clamp(travel / (advance * stride), 0.6, 1.5), 30, dt);
  }
}

const LOCOMOTION_CLIPS: ClipName[] = ["idle", "walk", "run", "air"];

// Spread first-use texture uploads over separate frames, before a new street brings people into view.
let warmedFrame = -1;

/** The chosen person on foot, or `person` where another one is to be shown. */
export function CharacterVisual({
  state,
  person,
  pedestrian,
}: {
  state: PersonState;
  person?: string;
  pedestrian?: boolean;
}) {
  const figure = useFigure(LOCOMOTION_CLIPS, person);
  const locomotion = useMemo(() => figure && new Locomotion(figure), [figure]);
  const pending = useMemo(() => (pedestrian && figure ? figure.textures.slice() : null), [figure, pedestrian]);
  useFrame(
    ({ gl }, delta) => {
      // While the city is loading, each model can upload one map per frame.
      if (pending?.length && (warmedFrame !== gl.info.render.frame || useGame.getState().phase === "loading")) {
        const texture = pending[pending.length - 1]!;
        if (texture.image) {
          gl.initTexture(texture);
          pending.pop();
          warmedFrame = gl.info.render.frame;
        }
      }
      locomotion?.update(state, Math.min(delta, 0.1));
    },
    pedestrian ? 0.97 : 0,
  );
  return figure && <primitive object={figure.root} />;
}

const DRIVING_CLIPS: ClipName[] = ["drive"];

/** The chosen person at the wheel of `car`. */
export function Driver({
  car,
  person,
  fittings: remoteFittings,
}: {
  car: CarState;
  person?: string;
  fittings?: CarFittings;
}) {
  const figure = useFigure(DRIVING_CLIPS, person);
  const driving = useMemo(() => figure && new Driving(figure), [figure]);
  const localFittings = usePlayerFittings((player) => player.fittings);
  const fittings = remoteFittings ?? localFittings;
  useLayoutEffect(() => driving?.sit(fittings), [driving, fittings]);
  useFrame(({ camera }, delta) => driving?.update(car, camera, Math.min(delta, 0.1)));
  return figure && <primitive object={figure.root} />;
}
