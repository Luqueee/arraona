import * as Engine from "@arraona/engine";

import { arrow, bend } from "../pictograms";
import { BLACK, BLUE, WHITE, flood, text } from "./primitives";
import type { Context } from "./primitives";

const BOARDS: Record<Engine.BoardKind, { ground: string; ink: string }> = {
  city: { ground: WHITE, ink: "#0d3f86" },
  industry: { ground: "#d9791c", ink: "#0d2f66" },
  grey: { ground: "#c9cccd", ink: "#1f2529" },
};
const TURN: Record<Engine.PanelArrow, number> = {
  up: 0,
  right: 90,
  left: -90,
  upLeft: -45,
  downRight: 135,
  bendLeft: 0,
};
const ROADS: [RegExp, string][] = [
  [/^C-/, "#e08a1e"],
  [/./, "#e8c62a"],
];

/** Draw a stack of direction boards. */
export function panel(c: Context, boards: Engine.Board[]): void {
  const { width, height, gap } = Engine.BOARD;
  const total = boards.length * (height + gap) - gap;
  // Between two boards one sees the frame that holds them.
  flood(c, "#5b6063");
  boards.forEach(({ kind, arrow: turn, lines, marks = [] }, i) => {
    const { ground, ink } = BOARDS[kind];
    c.save();
    c.translate(0, -total / 2 + height / 2 + i * (height + gap));
    c.beginPath();
    c.roundRect(-width / 2, -height / 2, width, height, 0.04);
    c.fillStyle = ground;
    c.fill();
    c.strokeStyle = c.fillStyle = ink;
    c.lineWidth = 0.014;
    c.beginPath();
    c.roundRect(-width / 2 + 0.018, -height / 2 + 0.018, width - 0.036, height - 0.036, 0.03);
    c.stroke();
    let from = -width / 2 + 0.07;
    let to = width / 2 - 0.07;
    if (turn) {
      // Beside the edge it points to.
      const atRight = turn === "right" || turn === "downRight";
      const x = atRight ? to - 0.11 : from + 0.11;
      if (atRight) to -= 0.27;
      else from += 0.27;
      c.save();
      c.translate(x, 0);
      if (turn === "bendLeft") {
        c.scale(-0.26, 0.26);
        bend(c, 0.17, 0.32);
      } else {
        c.rotate((TURN[turn] * Math.PI) / 180);
        arrow(c, 0.045, 0.11, 0, 0.12, 0, -0.12);
      }
      c.restore();
    }
    to = drawMarks(c, marks, to, ink);
    drawLines(c, lines, from, [to, ink]);
    c.restore();
  });
}

/** Draw service symbols and return the remaining right edge. */
function drawMarks(c: Context, marks: NonNullable<Engine.Board["marks"]>, to: number, ink: string): number {
  for (const mark of marks) {
    to -= 0.22;
    c.fillStyle = BLUE;
    c.beginPath();
    c.roundRect(to + 0.02, -0.1, 0.2, 0.2, 0.02);
    c.fill();
    c.fillStyle = WHITE;
    text(c, mark === "parking" ? "P" : "H", to + 0.12, 0, 0.2);
    c.fillStyle = ink;
  }
  return to;
}

/** Draw the destinations and their optional road badges. */
function drawLines(c: Context, lines: Engine.Board["lines"], from: number, [to, ink]: [number, string]): void {
  const size = lines.length > 1 ? 0.15 : 0.19;
  lines.forEach(({ text: value, road }, k) => {
    const y = (k - (lines.length - 1) / 2) * 0.145;
    let end = to;
    if (road) {
      end -= 0.27;
      c.fillStyle = ROADS.find(([re]) => re.test(road))![1];
      c.fillRect(end + 0.02, y - 0.055, 0.25, 0.11);
      c.fillStyle = BLACK;
      text(c, road, end + 0.145, y, 0.105, 0.23);
      c.fillStyle = ink;
    }
    text(c, value, from, y, size, end - from, "left");
  });
}
