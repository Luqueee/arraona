import { CAR, type DrivingEvent, type Ring } from "../game/contracts";
import { runtime } from "../game/state";
import { type MapTheme, PLAYER, ROUTE } from "./map/mapTheme";

export interface Route {
  event: DrivingEvent;
  path: Path2D;
  points: Ring;
}

export function buildRoute(event: DrivingEvent): Route {
  // Circuits come open; drawing them needs the leg back to the start.
  const points = event.kind === "circuit" ? [...event.path, event.path[0]!, event.path[1]!] : event.path;
  const path = new Path2D();
  for (let i = 0; i < points.length; i += 2) path.lineTo(points[i]!, points[i + 1]!);
  return { event, path, points };
}

/** The way to go, over the streets. The context must map metres to pixels at `scale`; `width` is in pixels. */
export function strokeRoute(ctx: CanvasRenderingContext2D, { path }: Route, scale: number, width: number) {
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  ctx.strokeStyle = "#fff";
  ctx.lineWidth = (width * 1.5) / scale;
  ctx.stroke(path);
  ctx.strokeStyle = ROUTE;
  ctx.lineWidth = width / scale;
  ctx.stroke(path);
}

export interface Marks {
  arrow: Path2D;
  car: Path2D;
  /** The camera drone from above: four rotors on their arms and a nose that points ahead. */
  drone: Path2D;
  /** A sewing button: the next checkpoint. */
  button: Path2D;
  /** A ball-headed pin stuck in at the origin: the address searched for. */
  pin: Path2D;
}

export function buildMarks(): Marks {
  const button = new Path2D();
  button.arc(0, 0, 8.5, 0, 2 * Math.PI);
  for (const [x, y] of [
    [-2.7, -2.7],
    [2.7, -2.7],
    [-2.7, 2.7],
    [2.7, 2.7],
  ] as const) {
    button.moveTo(x + 1.5, y);
    button.arc(x, y, 1.5, 0, 2 * Math.PI);
  }
  const drone = new Path2D("M0 -13L3.2 -8.2L-3.2 -8.2Z");
  // The arms, a cross of 10 by 2.6 turned by an eighth, end where the rotors begin.
  const cross = new Path2D("M-1.3 -5H1.3V-1.3H5V1.3H1.3V5H-1.3V1.3H-5V-1.3H-1.3Z");
  drone.addPath(cross, new DOMMatrix().rotate(45));
  for (const [x, y] of [
    [-6, -6],
    [6, -6],
    [-6, 6],
    [6, 6],
  ] as const) {
    drone.moveTo(x + 3.5, y);
    drone.arc(x, y, 3.5, 0, 2 * Math.PI);
  }
  return {
    drone,
    arrow: new Path2D("M0 -10L8 8.5L0 4.6L-8 8.5Z"),
    car: new Path2D("M-4 -6.5Q0 -9 4 -6.5V7Q0 8.5 -4 7Z"),
    pin: new Path2D("M0 0L-1.4 -13.2A6.5 6.5 0 1 1 1.4 -13.2Z"),
    button,
  };
}

export function drawMark(
  ctx: CanvasRenderingContext2D,
  shape: Path2D,
  x: number,
  y: number,
  angle: number,
  scale: number,
  fill: string,
  outline: string,
) {
  const cos = Math.cos(angle) * scale;
  const sin = Math.sin(angle) * scale;
  ctx.setTransform(cos, sin, -sin, cos, x, y);
  ctx.lineJoin = "round";
  ctx.lineWidth = 3.6;
  ctx.strokeStyle = outline;
  ctx.stroke(shape);
  ctx.fillStyle = fill;
  ctx.fill(shape, "evenodd");
}

/** Whoever the player is right now: blue, edged in white, a little above the plan. */
export function drawPlayer(
  ctx: CanvasRenderingContext2D,
  shape: Path2D,
  x: number,
  y: number,
  angle: number,
  scale: number,
) {
  ctx.shadowColor = "rgb(10 20 30 / 0.45)";
  ctx.shadowBlur = 5 * scale;
  ctx.shadowOffsetY = 1.5 * scale;
  drawMark(ctx, shape, x, y, angle, scale, PLAYER, "#fff");
  ctx.shadowColor = "transparent";
}

/** Every traffic car in view, on a map centred at (px, pz) on pixel (cx, cy) and turned by `heading`. */
export function drawTraffic(
  ctx: CanvasRenderingContext2D,
  { traffic }: MapTheme,
  px: number,
  pz: number,
  heading: number,
  scale: number,
  cx: number,
  cy: number,
  minLength: number,
) {
  const { width, height } = ctx.canvas;
  const cos = Math.cos(heading);
  const sin = Math.sin(heading);
  const length = Math.max(minLength, CAR.length * scale);
  const breadth = length * 0.52;
  ctx.fillStyle = traffic;
  for (const car of runtime.traffic) {
    if (!car.active) continue;
    const dx = car.x - px;
    const dz = car.z - pz;
    const x = cx + (dx * cos - dz * sin) * scale;
    const y = cy + (dx * sin + dz * cos) * scale;
    if (x < -length || y < -length || x > width + length || y > height + length) continue;
    const a = Math.cos(heading - car.heading);
    const b = Math.sin(heading - car.heading);
    ctx.setTransform(a, b, -b, a, x, y);
    ctx.fillRect(-breadth / 2, -length / 2, breadth, length);
  }
}

export function carHeading(): number {
  const [x, y, z, w] = runtime.car.quaternion;
  return Math.atan2(2 * (w * y + x * z), 1 - 2 * (x * x + y * y));
}
