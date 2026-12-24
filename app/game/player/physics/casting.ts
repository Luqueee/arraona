import shops from "../food-shops.json";

// Casting weights for this fictional roster, not population statistics. Overlapping areas add up.
export function pickResident<T extends { id: string; visible: boolean }>(
  people: readonly T[],
  chosen: string,
  x: number,
  z: number,
  roll: number,
): T | undefined {
  const torre = ((x - 1500) / 370) ** 2 + ((z + 104) / 300) ** 2 <= 1;
  let food = false;
  for (const shop of shops) {
    const dx = shop[0]! - x;
    if (dx > 45) break;
    if (dx >= -45 && dx * dx + (shop[1]! - z) ** 2 <= 45 ** 2) {
      food = true;
      break;
    }
  }
  const weight = (id: string) => {
    switch (id) {
      case "nuria":
      case "pau":
      case "montse":
        return 2;
      case "karim":
      case "salma":
        return torre ? 5 : 1;
      case "arjun":
      case "priya":
        return food ? 5 : 1;
      default:
        return 1;
    }
  };
  let total = 0;
  for (const p of people) if (!p.visible && p.id !== chosen) total += weight(p.id);
  let ticket = roll * total;
  for (const p of people) {
    if (p.visible || p.id === chosen) continue;
    ticket -= weight(p.id);
    if (ticket < 0) return p;
  }
}
