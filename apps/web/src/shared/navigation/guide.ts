import { runtime, useGame, whereabouts } from "@arraona/shared";
import { useCells } from "~/shared/world";
import { Announcer, announce, type Origin, type Plan } from "@arraona/navigation";
import { live } from "./live";
import type { RouteOrder, RouteReply } from "./route-worker";
import { type Destination, useNav } from "./store";
import { voice } from "./voice";

// Follows the player along the route: how far it is to the next turn, what to say, and when to look for another way.

/** Beyond the kerb of the street that the route follows, metres. */
const OFF_KERB = 5;
const LEAST_OFF = 8;
/** Closer than that but heading elsewhere counts too, once it lasts, metres and seconds. */
const ASTRAY = 4;
const ASTRAY_TIME = 0.25;
/** Going back along the route for this long is driving the wrong way, metres. */
const BACKWARDS = 14;
/** Slower than this a car is manoeuvring, m/s. */
const MOVING = 2;
/** Nobody drives this far between two frames: the player has been set down elsewhere, metres. */
const LEAP = 30;
/** The route is looked for this far behind and ahead of where the car was, metres. */
const BEHIND = 25;
const AHEAD = 90;
/** Between two searches while the car keeps leaving the route, seconds. */
const PATIENCE = 0.7;
/** Between two searches when there is no way, seconds. */
const NO_WAY = 3;
const ARRIVAL = 14;
const ARRIVED_TIME = 7000;

// ---------- the worker ----------

let worker: Worker | null = null;
let lastId = 0;
const waiting = new Map<number, PromiseWithResolvers<Plan | null>>();

function ask(route: RouteOrder["route"]): Promise<Plan | null> {
  if (!worker) {
    worker = new Worker(new URL("./route-worker.ts", import.meta.url), { type: "module" });
    worker.onmessage = ({ data }: MessageEvent<RouteReply>) => {
      const asker = waiting.get(data.id)!;
      waiting.delete(data.id);
      if ("error" in data) asker.reject(new Error(data.error));
      else asker.resolve(data.plan);
    };
  }
  const id = ++lastId;
  const answer = Promise.withResolvers<Plan | null>();
  waiting.set(id, answer);
  worker.postMessage({ id, cells: useCells.getState().known, route } satisfies RouteOrder);
  return answer.promise;
}

/** Has the streets read by the time somebody asks for a route. */
export function prepareRoutes() {
  ask(null).catch(() => undefined);
}

function carHeading(): number {
  const [x, y, z, w] = runtime.car.quaternion;
  return Math.atan2(2 * (w * y + x * z), 1 - 2 * (x * x + y * y));
}

/** Where a route begins now: at the car, or at the feet of somebody who walks. */
function origin(): Origin {
  if (runtime.mode === "foot") {
    const [x, , z] = runtime.person.position;
    return { x, z, heading: null };
  }
  const [x, , z] = runtime.car.position;
  return { x, z, heading: carHeading() };
}

// ---------- the route ----------

let announcer = new Announcer();
/** Counts what the player asked for, so that late answers to older wishes are ignored. */
let wish = 0;
let searching = false;
let nextSearch = 0;
let astray = 0;
let farthest = 0;
let lastX = Number.NaN;
let lastZ = Number.NaN;
let lastTime = 0;
let goodbye: number | undefined;

/** Shows the way to a place on the map, without setting off. */
export function previewRoute(to: Destination | null) {
  const own = ++previews;
  if (!to) {
    if (useNav.getState().preview) useNav.setState({ preview: null });
    return;
  }
  useNav.setState({ preview: { to, plan: null, failed: false } });
  const settle = (plan: Plan | null) => {
    if (own === previews) useNav.setState({ preview: { to, plan, failed: plan === null } });
  };
  ask({ from: origin(), goal: to.goal, pin: to.pin }).then(settle, () => settle(null));
}
let previews = 0;

export function startRoute(to: Destination) {
  const { preview } = useNav.getState();
  const known = preview?.to === to ? preview.plan : null;
  wish++;
  clearTimeout(goodbye);
  voice.stop();
  searching = false;
  nextSearch = 0;
  announcer = new Announcer();
  previews++;
  useNav.setState({ destination: to, plan: null, step: 0, status: "planning", preview: null });
  if (known) follow(known);
  else void search(performance.now() / 1000);
}

export function stopRoute() {
  wish++;
  clearTimeout(goodbye);
  voice.stop();
  searching = false;
  useNav.setState({ destination: null, plan: null, step: 0, status: "off" });
}

function follow(plan: Plan) {
  live.along = 0;
  live.point = 0;
  live.step = 0;
  live.distance = plan.steps[0]!.at;
  live.metresLeft = plan.length;
  live.secondsLeft = plan.seconds;
  astray = 0;
  farthest = 0;
  useNav.setState({ plan, step: 0, status: "driving" });
}

/** Silent: the old route stays on the map until the new one is there. */
async function search(now: number) {
  const { destination } = useNav.getState();
  if (!destination) return;
  const own = ++wish;
  searching = true;
  nextSearch = now + PATIENCE;
  const plan = await ask({ from: origin(), goal: destination.goal, pin: destination.pin }).catch(() => null);
  if (own !== wish) return;
  searching = false;
  if (plan) return follow(plan);
  nextSearch = performance.now() / 1000 + NO_WAY;
  useNav.setState({ plan: null, status: "lost" });
}

/** Puts the car on the route again. Returns its distance to it and whether it goes the same way. */
function locate({ line, at }: Plan, x: number, z: number, from: number, to: number) {
  let distance = Infinity;
  let along = live.along;
  let point = live.point;
  let bestDX = 0;
  let bestDZ = 0;
  let bestSpan = 1;
  let i = live.point;
  while (i > 0 && at[i]! > from) i--;
  for (; i < at.length - 1 && at[i]! <= to; i++) {
    const ax = line[2 * i]!;
    const az = line[2 * i + 1]!;
    const dx = line[2 * i + 2]! - ax;
    const dz = line[2 * i + 3]! - az;
    const span = Math.hypot(dx, dz);
    if (span === 0) continue;
    const f = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (span * span)));
    const d = Math.hypot(ax + dx * f - x, az + dz * f - z);
    if (d >= distance) continue;
    distance = d;
    along = at[i]! + span * f;
    point = i;
    bestDX = dx;
    bestDZ = dz;
    bestSpan = span;
  }
  return { distance, along, point, dirX: bestDX / bestSpan, dirZ: bestDZ / bestSpan };
}

/** Once per frame. Cheap, and without a route it does nothing. `now` in milliseconds. */
export function guide(now: number) {
  const { destination, plan, status, step: shownStep } = useNav.getState();
  if (!destination) return;
  const { phase, eventId } = useGame.getState();
  if (eventId !== null) return stopRoute();
  if (phase !== "playing") return voice.stop();
  const time = now / 1000;
  const dt = Math.min(0.1, time - lastTime);
  lastTime = time;

  live.waiting = runtime.mode !== "car";
  if (live.waiting) return voice.stop();
  const [x, , z] = whereabouts();
  const leapt = Math.hypot(x - lastX, z - lastZ) > LEAP;
  lastX = x;
  lastZ = z;
  if (status === "arrived") return;
  if (!plan) {
    if (!searching && time > nextSearch) void search(time);
    return;
  }

  let spot = locate(plan, x, z, live.along - BEHIND, live.along + AHEAD);
  const room = Math.max(LEAST_OFF, plan.half[spot.point]! + OFF_KERB);
  // A short cut, or a jump, may have led to a later part of it.
  if (spot.distance > room || leapt) spot = locate(plan, x, z, 0, plan.length);
  const { distance, along, point, dirX, dirZ } = spot;
  const { speed } = runtime.car;
  const heading = carHeading();
  const ahead = (-Math.sin(heading) * dirX - Math.cos(heading) * dirZ) * Math.sign(speed);
  const moving = Math.abs(speed) > MOVING;
  // On its way to the first street, which may be some way off, the car cannot be on the route yet.
  const approaching = along < 1 && plan.before > room && distance < plan.before + LEAST_OFF;
  farthest = Math.max(farthest, along);
  astray = moving && distance > ASTRAY + plan.half[point]! && ahead < 0.4 ? astray + dt : 0;
  const lost = approaching
    ? false
    : distance > room || astray > ASTRAY_TIME || (moving && ahead < -0.5 && farthest - along > BACKWARDS);
  if (ahead > 0 && moving) farthest = along;

  live.approaching = approaching;
  if (lost) {
    // What it was about to say is no longer true.
    voice.stop();
    // An answer on its way after a jump would be about the old place.
    if (leapt || (!searching && time > nextSearch)) void search(time);
    return;
  }

  let { step } = live;
  const { steps } = plan;
  while (step > 0 && steps[step - 1]!.end > along) step--;
  while (step < steps.length - 1) {
    const { kind, at, end } = steps[step]!;
    if ((kind === "roundabout" ? end - 4 : at) > along) break;
    // Turning round takes a while, and is not done until the car faces the other way.
    if (kind === "uturn" && ahead < 0.3 && along < end + BACKWARDS) break;
    step++;
  }
  live.along = along;
  live.point = point;
  live.step = step;
  // Inside a roundabout it is the exit that counts.
  live.distance = Math.max(0, (steps[step]!.at > along ? steps[step]!.at : steps[step]!.end) - along);
  live.metresLeft = plan.length - along;
  const i = Math.min(point, plan.at.length - 2);
  const span = plan.at[i + 1]! - plan.at[i]!;
  const passed = plan.time[i]! + (span > 0 ? (along - plan.at[i]!) / span : 0) * (plan.time[i + 1]! - plan.time[i]!);
  live.secondsLeft = plan.seconds - passed;
  if (step !== shownStep) useNav.setState({ step });

  if (live.metresLeft < ARRIVAL) return arrive(steps.at(-1)!);
  if (live.speaking || approaching) return;
  const phrase = announcer.next(plan, step, Math.max(0, steps[step]!.at - along), Math.abs(speed), time);
  if (phrase) voice.say(phrase);
}

function arrive(step: Plan["steps"][number]) {
  voice.stop();
  voice.say(announce(step, null, null));
  const { steps } = useNav.getState().plan!;
  useNav.setState({ status: "arrived", step: steps.length - 1 });
  clearTimeout(goodbye);
  goodbye = window.setTimeout(stopRoute, ARRIVED_TIME);
}
