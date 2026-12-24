// Shared by the worker of the cells and the page: no DOM and no three.js here.

export interface Cell {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Free pixels around each picture, so that its smaller versions do not mix with those of its neighbours. */
const GAP = 8;

/** Lays pictures out on a square sheet, `scale` pixels per metre and as large as they fit. */
export function layOut<Name extends string>(
  sizes: Record<Name, { width: number; height: number }>,
  side: number,
  scale: number,
): Record<Name, Cell> {
  const names = (Object.keys(sizes) as Name[]).sort(
    (a, b) => sizes[b].height - sizes[a].height || sizes[b].width - sizes[a].width,
  );
  for (let size = scale; ; size *= 0.96) {
    const cells = {} as Record<Name, Cell>;
    let [x, y, row] = [GAP, GAP, 0];
    for (const name of names) {
      const [width, height] = [Math.round(sizes[name].width * size), Math.round(sizes[name].height * size)];
      if (x + width + GAP > side) [x, y, row] = [GAP, y + row + GAP, 0];
      cells[name] = { x, y, width, height };
      row = Math.max(row, height);
      x += width + GAP;
    }
    if (y + row + GAP <= side) return cells;
  }
}
