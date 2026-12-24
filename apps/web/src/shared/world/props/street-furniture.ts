import type { CellId, WorldData } from "@arraona/shared";

/** Register street furniture before collision and visual placement diverge. */
export function placeStreetFurniture(id: CellId, props: WorldData["props"]) {
  if (id === "-1_0") {
    // Furniture faces the forecourt and stays inside the pavement, away from traffic.
    props.items.push(
      { type: "bench", variant: 0, x: 254, z: -299, heading: Math.PI / 2 },
      { type: "bench", variant: 0, x: 248, z: -299, heading: Math.PI / 2 },
      { type: "bin", variant: 0, x: 263, z: -299, heading: 0 },
    );
  }
  if (id === "0_-1") {
    // Benches on Antoni Forrellad, with a gap for the hospital bus stop.
    for (const along of [-10, -7.7, 4.4, 6.7, 9, 11.3, 13.6]) {
      props.items.push({ type: "bench", variant: 0, x: 236.4 + along * 0.866, z: 57 + along * 0.5, heading: 2.618 });
    }
  }
}
