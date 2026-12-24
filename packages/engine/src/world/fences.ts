import type { Fence } from "@arraona/shared";
import type { Sink } from "./buildings/walls";
import { type Frame, LAYER, RAIL, STANDING, makeFrame, pack } from "./buildings/writers";

/** Metres between posts. Between them a fence follows the ground in a straight line. */
const BAY = 3;
/** Half thickness of what a car runs into, metres. */
const HALF_THICK = 0.08;
/** Walls go down this far, so that no slope shows light under them. */
const FOOT = 0.4;

const GALVANISED = 0x8d9494;
const IRON = 0x2b2f30;
const POST = { mesh: pack(GALVANISED, LAYER.plain), rail: pack(IRON, LAYER.plain), guard: pack(0x9aa0a1, LAYER.plain) };
const WOOD = pack(0x6d5239, LAYER.plain);
const MASONRY = pack(0xb3aa9a, LAYER.roughPlaster);

type Height = (x: number, z: number) => number;

/** Visits the stretches between posts: a frame along each, and the ground at both ends. */
function eachBay({ path }: Fence, groundHeight: Height, visit: (frame: Frame, a: number, b: number) => void) {
  for (let i = 0; i + 3 < path.length; i += 2) {
    const [ax, az, bx, bz] = [path[i]!, path[i + 1]!, path[i + 2]!, path[i + 3]!];
    const count = Math.max(1, Math.round(Math.hypot(bx - ax, bz - az) / BAY));
    for (let k = 0; k < count; k++) {
      const at = (t: number) => [ax + (bx - ax) * t, az + (bz - az) * t] as const;
      const [px, pz] = at(k / count);
      const [qx, qz] = at((k + 1) / count);
      if (Math.hypot(qx - px, qz - pz) < 0.05) continue;
      visit(makeFrame(px, pz, qx, qz), groundHeight(px, pz), groundHeight(qx, qz));
    }
  }
}

export function addFence({ solid, rail }: Sink, fence: Fence, groundHeight: Height) {
  const { kind, height } = fence;
  eachBay(fence, groundHeight, (frame, a, b) => {
    const { length } = frame;
    /** A bar from post to post, between two heights above the ground. */
    const bar = (y0: number, y1: number, thick: number, color: number) => {
      const t = thick / 2;
      solid.quad(
        frame,
        [0, a + y0, t, length, b + y0, t, length, b + y1, t, 0, a + y1, t],
        [0, y0, length, y0, length, y1, 0, y1],
        color,
      );
      solid.quad(
        frame,
        [length, b + y0, -t, 0, a + y0, -t, 0, a + y1, -t, length, b + y1, -t],
        [0, y0, length, y0, length, y1, 0, y1],
        color,
      );
      solid.quad(
        frame,
        [0, a + y1, t, length, b + y1, t, length, b + y1, -t, 0, a + y1, -t],
        [0, 0, length, 0, length, thick, 0, thick],
        color,
      );
    };
    const post = (top: number, thick: number, color: number) =>
      solid.box(frame, -thick / 2, thick / 2, a - 0.2, a + top, -thick / 2, thick / 2, color, STANDING);
    if (kind === "wall") bar(-FOOT, height, 0.2, MASONRY);
    else if (kind === "wood") {
      post(height, 0.12, WOOD);
      bar(height * 0.4, height * 0.4 + 0.1, 0.05, WOOD);
      bar(height - 0.16, height - 0.06, 0.05, WOOD);
    } else if (kind === "guard") {
      post(height - 0.05, 0.1, POST.guard);
      bar(height - 0.31, height, 0.08, POST.guard);
    } else {
      post(height + 0.05, 0.06, POST[kind]);
      rail.panel(
        frame,
        0,
        0,
        length,
        0,
        a + 0.05,
        height - 0.05,
        RAIL.bars,
        kind === "mesh" ? GALVANISED : IRON,
        b - a,
      );
    }
  });
}

/** Both faces and the top of every fence, for the car. */
export function fenceCollision(
  fences: readonly Fence[],
  groundHeight: Height,
): { positions: number[]; indices: number[] } {
  const positions: number[] = [];
  const indices: number[] = [];
  for (const fence of fences) {
    eachBay(fence, groundHeight, ({ x, z, tx, tz, nx, nz, length }, a, b) => {
      const k = positions.length / 3;
      for (const out of [HALF_THICK, -HALF_THICK]) {
        const [px, pz] = [x + nx * out, z + nz * out];
        const [qx, qz] = [px + tx * length, pz + tz * length];
        positions.push(px, a - FOOT, pz, qx, b - FOOT, qz, qx, b + fence.height, qz, px, a + fence.height, pz);
      }
      for (const [p, q, r, s] of [
        [0, 1, 2, 3],
        [5, 4, 7, 6],
        [3, 2, 6, 7],
      ] as const) {
        indices.push(k + p, k + q, k + r, k + p, k + r, k + s);
      }
    });
  }
  return { positions, indices };
}
