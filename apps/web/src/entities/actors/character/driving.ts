import { type Bone, MathUtils, type Object3D, Quaternion, Vector3 } from "three";

import * as Engine from "@arraona/engine";
import { type CarState, runtime } from "@arraona/shared";

import { type CarFittings, gearKnobPose, type Pedal, pedalPose } from "../vehicle/car/fittings";
import { Arm } from "./arm";
import { ROLLS, type Wheel } from "./arm-poses";
import { Leg } from "./leg";
import { AXIS_X, from, knobAt, rotateWorld, shaft, to } from "./limb-ik";

const HEAD_HIDDEN_WITHIN = 0.35;
/** The seat slides this far forwards and backwards from where the car puts it. */
const SEAT_TRAVEL = [-0.09, 0.07] as const;
const FLOOR = 0.23;
/** Height of the ball of a foot that leans on a pedal. */
const BALL_HEIGHT = 0.1;

const { clamp, damp } = MathUtils;
const driverVisible = (car: CarState) =>
  car !== runtime.car || runtime.mode === "car" || (runtime.mode === "fly" && !runtime.person.visible);
/** Posture of the driver: seat, arms on the wheel, spine and head. */
export class Driving {
  private readonly left: Arm;
  private readonly right: Arm;
  private readonly leftLeg: Leg;
  private readonly rightLeg: Leg;
  /** Right foot: 0 on the throttle, 1 on the brake. Left foot: 0 on its rest, 1 on the clutch. */
  private braking = 0;
  private clutching = 0;
  private readonly foot = new Vector3();
  private readonly sole = new Vector3();
  private readonly neck: Bone;
  private readonly head: Bone;
  private readonly spine: Bone;
  private readonly seat = new Vector3();
  private readonly wheel: Wheel = { centre: new Vector3(), turned: new Quaternion() };
  /** The car she has just sat down in; her hands and seat are fitted to it on the next frame. */
  private unfitted: CarFittings | null = null;
  private fittings: CarFittings | null = null;
  private ratio = 0;
  /** The rim her hands are fitted to. */
  private rim = { radius: 0, thickness: 0 };
  private readonly centre = new Vector3();
  private readonly turned = new Quaternion();
  private readonly up = new Vector3();
  private readonly ahead = new Vector3();
  private readonly spin = new Quaternion();
  /** Bones turned on top of the clip. The mixer skips values that did not change, so they are put back by hand. */
  private readonly touched: { bone: Bone; posed: Quaternion }[];
  private look = 0;
  private sway = 0;

  /** Bind the driver to this skeleton before fitting it to a seat. */
  constructor(private readonly figure: Engine.Figure) {
    this.left = new Arm(figure, "l");
    this.right = new Arm(figure, "r");
    this.leftLeg = new Leg(figure, "l");
    this.rightLeg = new Leg(figure, "r");
    const { closed, open } = this.right.model.grasp(Engine.knob, Engine.knobApproach());
    for (const arm of [this.left, this.right]) {
      arm.lever = { closed: arm.model.pose(closed), open: arm.model.pose(open) };
    }
    this.neck = figure.bone("neck_01");
    this.head = figure.bone("head");
    this.spine = figure.bone("spine_01");
    const limbs = [this.left, this.right, this.leftLeg, this.rightLeg].flatMap(({ bones }) => bones);
    this.touched = [this.spine, this.neck, this.head, ...limbs].map((bone) => ({
      bone,
      posed: bone.quaternion.clone(),
    }));
    Engine.setWeight(figure.action("drive"), 1);
    // The car's own caster stands for everything in it.
    figure.root.traverse((node) => {
      node.castShadow = false;
    });
  }

  /** Moves the driver to the seat of another car. */
  sit(fittings: CarFittings) {
    this.unfitted = fittings;
  }

  /** Fit the hand poses to the current rim dimensions. */
  private takeRim(radius: number, thickness: number) {
    this.rim = { radius, thickness };
    const surface = Engine.rim(radius, thickness);
    const { model } = this.right;
    const hold = (i: number, near?: Engine.Hold) =>
      model.grasp(surface, Engine.rimApproach(radius, thickness, ROLLS[i]!), near);
    // Each hold starts from its neighbour's, so that they can be mixed.
    const middle = (ROLLS.length - 1) / 2;
    const holds: Engine.Hold[] = [];
    holds[middle] = hold(middle);
    for (let i = middle + 1; i < ROLLS.length; i++) holds[i] = hold(i, holds[i - 1]);
    for (let i = middle - 1; i >= 0; i--) holds[i] = hold(i, holds[i + 1]);
    this.left.hold(holds);
    this.right.hold(holds);
  }

  /** Sets the hands to the rim and slides the seat until the arms are comfortably bent. */
  private fit(fittings: CarFittings) {
    this.unfitted = null;
    this.fittings = fittings;
    const { seat } = fittings;
    this.ratio = seat.ratio;
    this.wheel.turned.setFromAxisAngle(AXIS_X, -seat.wheelTilt);
    this.wheel.centre.set(0, 0, seat.rimOffset).applyQuaternion(this.wheel.turned);
    this.wheel.centre.x += seat.wheel[0];
    this.wheel.centre.y += seat.wheel[1];
    this.wheel.centre.z += seat.wheel[2];
    const { root } = this.figure;
    root.position.set(...seat.hip);
    root.quaternion.identity();
    root.updateMatrixWorld(true);
    // Finding the holds takes a few hundred milliseconds; most changes of fittings leave the rim as it was.
    if (seat.wheelRadius !== this.rim.radius || seat.rimThickness !== this.rim.thickness)
      this.takeRim(seat.wheelRadius, seat.rimThickness);
    let slide = 0;
    // The best roll depends on where the shoulders are, and the seat on the hold.
    for (let i = 0; i < 3; i++) {
      slide = clamp((this.left.slack(this.wheel) + this.right.slack(this.wheel)) / 2, SEAT_TRAVEL[0], SEAT_TRAVEL[1]);
      this.left.straighten(this.wheel, slide);
      this.right.straighten(this.wheel, slide);
    }
    this.seat.set(...seat.hip);
    this.seat.z += slide;
  }

  /** Position the foot relative to the pedal and cabin floor. */
  private press(
    { clutch, brake, throttle }: NonNullable<CarFittings["pedals"]>,
    floor: number,
    car: CarState,
    dt: number,
  ) {
    const { root } = this.figure;
    if (car.brake > 0.02) this.braking = damp(this.braking, 1, 14, dt);
    else if (car.throttle > 0.02) this.braking = damp(this.braking, 0, 14, dt);
    // On the clutch before it goes down, off it once it is up.
    this.clutching = damp(this.clutching, car.shift.clutch > 0.01 || car.shift.hand > 0.05 ? 1 : 0, 16, dt);
    this.onPedal(throttle, car.throttle, floor);
    from.copy(this.foot);
    this.onPedal(brake, car.brake, floor);
    this.foot.lerpVectors(from, this.foot, this.braking);
    this.rightLeg.press(this.foot, floor, 1, Math.sin(this.braking * Math.PI) * 0.03, root, car);
    this.onPedal(clutch, car.shift.clutch, floor);
    this.leftLeg.press(this.foot, floor, this.clutching, Math.sin(this.clutching * Math.PI) * 0.03, root, car);
  }

  /** Point of a pedal under the ball of the foot, as high on its face as a heel on the floor puts it. */
  private onPedal(pedal: Pedal, pressed: number, floor: number) {
    pedalPose(pedal, pressed, this.foot, this.sole);
    const higher = clamp(floor + BALL_HEIGHT - this.foot.y, 0, 0.04);
    this.foot.y += higher;
    this.foot.z -= (higher * this.sole.y) / this.sole.z;
  }

  /** Synchronize the seated pose with the controls and camera each frame. */
  update(car: CarState, camera: Object3D, dt: number) {
    const { root, mixer, headParts } = this.figure;
    root.visible = driverVisible(car);
    if (!root.visible) return;
    for (const { bone, posed } of this.touched) bone.quaternion.copy(posed);
    mixer.update(dt);
    for (const { bone, posed } of this.touched) posed.copy(bone.quaternion);
    if (this.unfitted) this.fit(this.unfitted);
    root.quaternion.fromArray(car.quaternion);
    const origin = from.fromArray(car.position);
    root.position.copy(this.seat).applyQuaternion(root.quaternion).add(origin);
    this.centre.copy(this.wheel.centre).applyQuaternion(root.quaternion).add(origin);

    // The same wheel CarVisual turns the steering wheel by.
    const steer = car.wheels[0]!.steer;
    this.up.set(0, 1, 0).applyQuaternion(root.quaternion);
    this.ahead.set(0, 0, 1).applyQuaternion(root.quaternion);

    // Shoulders give way to the outside of the bend.
    this.sway = damp(this.sway, clamp(steer * car.speed * Math.abs(car.speed) * 0.0022, -0.07, 0.07), 4, dt);
    root.updateMatrixWorld(true);
    rotateWorld(this.spine, this.spin.setFromAxisAngle(this.ahead, -this.sway));
    this.look = damp(this.look, clamp(steer * 1.1, -0.45, 0.45), 5, dt);
    rotateWorld(this.neck, this.spin.setFromAxisAngle(this.up, this.look * 0.35));
    this.neck.updateMatrixWorld(true);
    rotateWorld(this.head, this.spin.setFromAxisAngle(this.up, this.look * 0.65));
    this.spine.updateMatrixWorld(true);

    this.turned.multiplyQuaternions(root.quaternion, this.wheel.turned);
    const wheel = steer * this.ratio;
    const { lever, pedals, seat } = this.fittings!;
    const away = lever ? clamp(car.shift.hand, 0, 1) : 0;
    if (lever) gearKnobPose(lever, car.shift, knobAt, shaft);
    const left = lever && lever.pivot.x < seat.wheel[0] ? away : 0;
    const right = away - left;
    this.left.update(wheel, this.right.busy || right > 0, this.centre, this.turned, root, car, dt, left);
    this.right.update(wheel, this.left.busy || left > 0, this.centre, this.turned, root, car, dt, right);
    if (pedals) this.press(pedals, seat.hip[1] - FLOOR, car, dt);

    // Joint at the base of the skull; the eyes are 9 cm above and ahead.
    from.setFromMatrixPosition(this.head.matrixWorld).addScaledVector(this.up, 0.06).addScaledVector(this.ahead, -0.06);
    const inside = to.setFromMatrixPosition(camera.matrixWorld).distanceTo(from) < HEAD_HIDDEN_WITHIN;
    for (const part of headParts) part.visible = !inside;
  }
}
