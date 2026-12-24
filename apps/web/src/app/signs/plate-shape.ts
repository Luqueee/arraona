/** Outline of a plate, for the shader, which cuts it out of its cell. */
const SHAPE = { board: 0, circle: 1, warning: 2, yield: 3, octagon: 4 } as const;

export const shapeOf = (code: string): number => {
  if (code === "R-1") return SHAPE.yield;
  if (code === "R-2") return SHAPE.octagon;
  if (code.startsWith("P-")) return SHAPE.warning;
  return code.startsWith("R-") && code !== "R-6" ? SHAPE.circle : SHAPE.board;
};
