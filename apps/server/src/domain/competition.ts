type Standing = { retired: boolean; next: number; time: number | null; distance: number };

/** Active drivers rank first, then progress, finish time and distance to the next gate. */
export function compareStandings(a: Standing, b: Standing): number {
  return (
    Number(a.retired) - Number(b.retired) ||
    b.next - a.next ||
    (a.time ?? Infinity) - (b.time ?? Infinity) ||
    a.distance - b.distance
  );
}
