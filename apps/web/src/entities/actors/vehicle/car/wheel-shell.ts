import { BoxGeometry, CylinderGeometry, LatheGeometry, Mesh, MeshStandardMaterial, Vector2 } from "three";

import type { CarSize } from "@arraona/shared";

// The baked sports wheel contains tread blocks and lettering but gaps between them.
// Close the carcass just inside the detail, leaving the spokes and hub exposed.
/** Approximate the tyre envelope from the vehicle dimensions. */
export function wheelShell({ wheelRadius: r, wheelWidth }: CarSize, segments: number) {
  const half = wheelWidth / 2;
  const profile = [
    [0.76, 0.88],
    [0.82, 0.94],
    [0.93, 0.93],
    [0.99, 0.8],
    [0.99, -0.8],
    [0.93, -0.93],
    [0.82, -0.94],
    [0.76, -0.88],
    [0.76, 0.88],
  ] as const;
  const rubber = new MeshStandardMaterial({ color: 0x242526, roughness: 0.86 });
  rubber.name = "tyre_shell";
  const tyre = new LatheGeometry(
    profile.map(([radius, x]) => new Vector2(radius * r, x * half)),
    segments,
  );
  tyre.rotateZ(Math.PI / 2);
  const disc = new CylinderGeometry(0.765 * r, 0.765 * r, 0.025, segments).rotateZ(Math.PI / 2);
  const steel = new MeshStandardMaterial({ color: 0x656669, metalness: 0.7, roughness: 0.48 });
  steel.name = "brake_disc";
  return [new Mesh(tyre, rubber), new Mesh(disc, steel)];
}

/** A closed undertray and tyre footprints for the shadow pass only. */
export function runningGearShadow({ track, wheelbase, wheelRadius, wheelWidth, length }: CarSize) {
  const material = new MeshStandardMaterial();
  const floor = new BoxGeometry(track, 0.22, length * 0.9).translate(0, 0.28, 0);
  const parts: Mesh[] = [new Mesh(floor, material)];
  for (const x of [-track / 2, track / 2]) {
    for (const z of [-wheelbase / 2, wheelbase / 2]) {
      const tyre = new CylinderGeometry(wheelRadius, wheelRadius, wheelWidth, 16);
      parts.push(new Mesh(tyre.rotateZ(Math.PI / 2).translate(x, wheelRadius, z), material));
    }
  }
  return parts;
}
