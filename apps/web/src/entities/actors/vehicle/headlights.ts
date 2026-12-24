import { type Group, SpotLight } from "three";

export function headlights(root: Group, lamp: readonly [number, number, number]) {
  const beams: SpotLight[] = [];
  const [x, y, z] = lamp;
  for (const side of [-1, 1]) {
    const beam = new SpotLight("#ffeccf", 0, 70, 0.62, 0.75, 1.8);
    beam.position.set(side * x, y, z);
    beam.target.position.set(side * x * 1.15, 0, z - 12);
    root.add(beam, beam.target);
    beams.push(beam);
  }
  return beams;
}
