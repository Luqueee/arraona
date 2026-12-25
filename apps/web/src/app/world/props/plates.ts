import { BufferGeometry, Float32BufferAttribute } from "three";
import { PLATES_PER_POST } from "@arraona/engine";

/** Front and back of every plate, unit squares that the shader makes as large as they are, and the arm. */
export function plateGeometry(): BufferGeometry {
  const positions: number[] = [];
  const normals: number[] = [];
  const parts: number[] = [];
  const index: number[] = [];
  const quad = (corners: number[][], normal: number[], slot: number, front: number) => {
    const first = positions.length / 3;
    for (const corner of corners) {
      positions.push(...corner);
      normals.push(...normal);
      parts.push(slot, front);
    }
    index.push(first, first + 1, first + 2, first, first + 2, first + 3);
  };
  for (let slot = 0; slot < PLATES_PER_POST; slot++) {
    // The front looks along -Z.
    quad(
      [
        [0.5, -0.5, 0],
        [-0.5, -0.5, 0],
        [-0.5, 0.5, 0],
        [0.5, 0.5, 0],
      ],
      [0, 0, -1],
      slot,
      1,
    );
    quad(
      [
        [-0.5, -0.5, 0],
        [0.5, -0.5, 0],
        [0.5, 0.5, 0],
        [-0.5, 0.5, 0],
      ],
      [0, 0, 1],
      slot,
      0,
    );
  }
  appendArm(quad);
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new Float32BufferAttribute(positions, 3));
  geometry.setAttribute("normal", new Float32BufferAttribute(normals, 3));
  geometry.setAttribute("aPart", new Float32BufferAttribute(parts, 2));
  geometry.setIndex(index);
  return geometry;
}

function appendArm(quad: (corners: number[][], normal: number[], slot: number, front: number) => void) {
  const slot = PLATES_PER_POST;
  quad(
    [
      [0, 1, -1],
      [0, 1, 1],
      [1, 1, 1],
      [1, 1, -1],
    ],
    [0, 1, 0],
    slot,
    0,
  );
  quad(
    [
      [0, -1, 1],
      [0, -1, -1],
      [1, -1, -1],
      [1, -1, 1],
    ],
    [0, -1, 0],
    slot,
    0,
  );
  quad(
    [
      [1, -1, -1],
      [0, -1, -1],
      [0, 1, -1],
      [1, 1, -1],
    ],
    [0, 0, -1],
    slot,
    0,
  );
  quad(
    [
      [0, -1, 1],
      [1, -1, 1],
      [1, 1, 1],
      [0, 1, 1],
    ],
    [0, 0, 1],
    slot,
    0,
  );
}
