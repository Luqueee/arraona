import { CanvasTexture, SRGBColorSpace, Vector4 } from "three";
import { BOARD, type Board, type BoardKind, PANELS, type PanelArrow } from "./panels";
import {
  area,
  arrow,
  bend,
  bicycle,
  bus,
  car,
  children,
  dot,
  house,
  lettering,
  line,
  loadLettering,
  motorbike,
  truck,
  walker,
  wheelchair,
} from "./pictograms";
import { PLATE_CODES, PLATES } from "./plates";
import { layOut } from "./sheet";

// The plates of the Spanish catalogue, drawn by ourselves after the official figures (Reglamento General de Circulación).

type Context = CanvasRenderingContext2D;

const RED = "#b3131b";
const BLUE = "#0b4a9e";
const WHITE = "#eef0ee";
const BLACK = "#16171a";
const GREY = "#7d8286";

const SIDE = 2048;
/** Outline of a plate, for the shader, which cuts it out of its cell. */
const SHAPE = { board: 0, circle: 1, warning: 2, yield: 3, octagon: 4 } as const;

const shapeOf = (code: string): number => {
  if (code === "R-1") return SHAPE.yield;
  if (code === "R-2") return SHAPE.octagon;
  if (code.startsWith("P-")) return SHAPE.warning;
  return code.startsWith("R-") && code !== "R-6" ? SHAPE.circle : SHAPE.board;
};

function inside(c: Context, x: number, y: number, size: number, draw: (c: Context) => void): void {
  c.save();
  c.translate(x, y);
  c.scale(size, size);
  draw(c);
  c.restore();
}

/** Text in the middle of (x, y), `size` high, narrower when it would be wider than `most`. */
function text(
  c: Context,
  value: string,
  x: number,
  y: number,
  size: number,
  most = Infinity,
  align: CanvasTextAlign = "center",
): void {
  c.save();
  c.font = lettering(100);
  c.textAlign = align;
  c.textBaseline = "alphabetic";
  c.translate(x, y + size * 0.35);
  const k = size / 100;
  c.scale(Math.min(k, most / c.measureText(value).width), k);
  c.fillText(value, 0, 0);
  c.restore();
}

function flood(c: Context, colour: string): void {
  c.fillStyle = colour;
  c.fillRect(-1, -1, 2, 2);
}

function slash(c: Context, colour: string, width: number, reach: number, down = true): void {
  c.strokeStyle = colour;
  const r = reach * Math.SQRT1_2;
  line(c, width, -r, down ? -r : r, r, down ? r : -r);
}

/** White inside a red ring. */
function forbidden(c: Context): void {
  flood(c, RED);
  c.fillStyle = WHITE;
  dot(c, 0, 0, 0.232);
  c.fillStyle = c.strokeStyle = BLACK;
}

function mandatory(c: Context): void {
  flood(c, BLUE);
  c.strokeStyle = WHITE;
  c.lineWidth = 0.012;
  c.beginPath();
  c.arc(0, 0, 0.284, 0, Math.PI * 2);
  c.stroke();
  c.fillStyle = WHITE;
}

function noParking(c: Context, radius: number, cross: boolean): void {
  c.fillStyle = RED;
  dot(c, 0, 0, radius);
  c.fillStyle = BLUE;
  dot(c, 0, 0, radius * 0.8);
  c.save();
  c.beginPath();
  c.arc(0, 0, radius * 0.84, 0, Math.PI * 2);
  c.clip();
  slash(c, RED, radius * 0.2, radius);
  if (cross) slash(c, RED, radius * 0.2, radius, false);
  c.restore();
}

/** Red triangle with a white middle; (0, 0) is the middle of the plate and the figure goes a little lower. */
function warning(c: Context, figure: (c: Context) => void, size = 0.26): void {
  flood(c, RED);
  const { width, height } = PLATES["P-20"]!;
  c.fillStyle = WHITE;
  area(c, 0, -height / 2 + 0.115, width / 2 - 0.1, height / 2 - 0.056, -width / 2 + 0.1, height / 2 - 0.056);
  c.fillStyle = c.strokeStyle = BLACK;
  inside(c, 0, 0.085, size, figure);
}

/** Blue board with a white line along its edge. */
function board(c: Context, width: number, height: number, ground = BLUE, ink = WHITE): void {
  flood(c, ground);
  c.strokeStyle = ink;
  c.lineWidth = 0.012;
  c.beginPath();
  c.roundRect(-width / 2 + 0.018, -height / 2 + 0.018, width - 0.036, height - 0.036, 0.025);
  c.stroke();
  c.fillStyle = ink;
}

/** P of parking with what it is for underneath. */
function parking(c: Context, below?: (c: Context) => void): void {
  const tall = below !== undefined;
  board(c, 0.6, tall ? 0.9 : 0.6);
  text(c, "P", 0, tall ? -0.17 : 0, tall ? 0.56 : 0.62);
  c.fillStyle = c.strokeStyle = WHITE;
  if (below) inside(c, 0, 0.25, 0.3, below);
}

/** Two lines of text, in the units of `inside`. */
const words =
  (...lines: string[]) =>
  (c: Context) =>
    lines.forEach((l, i) => text(c, l, 0, (i - (lines.length - 1) / 2) * 0.42, 0.44, 1.7));

function note(c: Context, code: string, ...lines: string[]): void {
  const { width, height } = PLATES[code]!;
  board(c, width, height, WHITE, BLACK);
  const size = Math.min(0.105, (height - 0.07) / lines.length);
  lines.forEach((l, i) => text(c, l, 0, (i - (lines.length - 1) / 2) * size * 1.08, size, width - 0.07));
}

function residential(c: Context): void {
  board(c, 0.9, 0.6);
  inside(c, 0.24, -0.02, 0.4, house);
  inside(c, -0.27, 0.02, 0.4, walker);
  inside(c, -0.04, 0.09, 0.26, walker);
  dot(c, 0.07, 0.19, 0.022);
  inside(c, 0.24, 0.18, 0.24, car);
}

function zone(c: Context, over: boolean): void {
  board(c, 0.6, 0.9, WHITE, over ? GREY : BLACK);
  text(c, "ZONA", 0, 0.31, 0.2, 0.46);
  c.fillStyle = over ? GREY : RED;
  dot(c, 0, -0.12, 0.25);
  c.fillStyle = WHITE;
  dot(c, 0, -0.12, 0.195);
  c.fillStyle = over ? GREY : BLACK;
  text(c, "30", 0, -0.12, 0.27);
  if (!over) return;
  c.strokeStyle = BLACK;
  for (const k of [-0.05, 0, 0.05]) line(c, 0.016, -0.24 + k, 0.36, 0.24 + k, -0.36);
}

function driveway(c: Context): void {
  board(c, 0.3, 0.42, WHITE, RED);
  text(c, "GUAL", 0, -0.145, 0.085, 0.24);
  text(c, "PERMANENT", 0, 0.165, 0.06, 0.24);
  c.save();
  c.translate(0, 0.01);
  noParking(c, 0.095, false);
  c.restore();
}

const limit = (value: string) => (c: Context) => {
  forbidden(c);
  text(c, value, 0, 0, 0.32, 0.37);
};
/** A turn that is not allowed. */
const noTurn = (draw: (c: Context) => void) => (c: Context) => {
  forbidden(c);
  draw(c);
  c.save();
  c.beginPath();
  c.arc(0, 0, 0.24, 0, Math.PI * 2);
  c.clip();
  slash(c, RED, 0.05, 0.27);
  c.restore();
};
const right = (c: Context) => inside(c, -0.02, 0.02, 0.44, (i) => bend(i, 0.14, 0.26));
const mirrored = (draw: (c: Context) => void) => (c: Context) => {
  c.save();
  c.scale(-1, 1);
  draw(c);
  c.restore();
};
const way =
  (...points: number[]) =>
  (c: Context) => {
    mandatory(c);
    c.strokeStyle = WHITE;
    arrow(c, 0.075, 0.17, ...points);
  };

const ART: Record<string, (c: Context) => void> = {
  "R-1": (c) => {
    flood(c, RED);
    c.fillStyle = WHITE;
    area(c, -0.235, -0.24, 0.235, -0.24, 0, 0.165);
  },
  "R-2": (c) => {
    flood(c, WHITE);
    c.fillStyle = RED;
    const [r, k] = [0.285, 0.285 * Math.tan(Math.PI / 8)];
    area(c, -k, -r, k, -r, r, -k, r, k, k, r, -k, r, -r, k, -r, -k);
    c.fillStyle = WHITE;
    text(c, "STOP", 0, 0, 0.27, 0.49);
  },
  "R-5": (c) => {
    forbidden(c);
    arrow(c, 0.05, 0.13, -0.075, -0.15, -0.075, 0.16);
    c.fillStyle = c.strokeStyle = RED;
    arrow(c, 0.05, 0.13, 0.085, 0.15, 0.085, -0.16);
  },
  "R-6": (c) => {
    board(c, 0.6, 0.6);
    c.strokeStyle = WHITE;
    arrow(c, 0.08, 0.19, 0.11, 0.21, 0.11, -0.22);
    c.fillStyle = c.strokeStyle = RED;
    arrow(c, 0.055, 0.14, -0.12, -0.18, -0.12, 0.19);
  },
  "R-100": forbidden,
  "R-101": (c) => {
    flood(c, RED);
    c.fillStyle = WHITE;
    c.fillRect(-0.215, -0.05, 0.43, 0.1);
  },
  "R-203": (c) => {
    forbidden(c);
    inside(c, 0, -0.04, 0.3, truck);
    line(c, 0.012, -0.15, 0.06, 0.15, 0.06);
    area(c, -0.17, 0.06, -0.13, 0.04, -0.13, 0.08);
    area(c, 0.17, 0.06, 0.13, 0.04, 0.13, 0.08);
    text(c, "10 m", 0, 0.13, 0.12);
  },
  "R-301-20": limit("20"),
  "R-301-30": limit("30"),
  "R-301-40": limit("40"),
  "R-301-50": limit("50"),
  "R-301-60": limit("60"),
  "R-301-70": limit("70"),
  "R-301-80": limit("80"),
  "R-301-90": limit("90"),
  "R-301-100": limit("100"),
  "R-301-120": limit("120"),
  "R-302": noTurn(right),
  "R-303": noTurn(mirrored(right)),
  "R-304": noTurn((c) => {
    c.lineCap = "butt";
    c.lineWidth = 0.055;
    c.beginPath();
    c.moveTo(0.085, 0.17);
    c.lineTo(0.085, -0.05);
    c.arc(0, -0.05, 0.085, 0, Math.PI, true);
    c.lineTo(-0.085, 0.06);
    c.stroke();
    area(c, -0.085, 0.165, -0.165, 0.04, -0.005, 0.04);
  }),
  "R-307": (c) => (flood(c, RED), noParking(c, 0.3, true)),
  "R-308": (c) => (flood(c, RED), noParking(c, 0.3, false)),
  "R-400a": way(-0.2, 0, 0.21, 0),
  "R-400b": way(0.2, 0, -0.21, 0),
  "R-400c": way(0, 0.2, 0, -0.21),
  "R-401a": way(-0.14, -0.14, 0.15, 0.15),
  "R-402": (c) => {
    mandatory(c);
    c.strokeStyle = WHITE;
    for (let i = 0; i < 3; i++) {
      c.save();
      c.rotate((i * Math.PI * 2) / 3);
      c.lineCap = "butt";
      c.lineWidth = 0.055;
      c.beginPath();
      // Against the clock, as one drives around here.
      c.arc(0, 0, 0.165, -0.2, -1.35, true);
      c.stroke();
      c.rotate(-1.35);
      area(c, 0.165, -0.13, 0.245, 0.02, 0.085, 0.02);
      c.restore();
    }
  },
  "R-403a": (c) => {
    way(-0.06, 0.2, -0.06, -0.22)(c);
    arrow(c, 0.065, 0.14, -0.06, 0.15, -0.06, 0.06, 0.2, 0.06);
  },
  "R-403b": (c) => mirrored(ART["R-403a"]!)(c),
  "P-3": (c) =>
    warning(c, (i) => {
      for (const [k, colour] of ["#c0141c", "#e0a010", "#138a48"].entries()) {
        i.fillStyle = colour;
        dot(i, 0, -0.4 + k * 0.4, 0.17);
      }
    }),
  "P-13a": (c) => warning(c, (i) => ((i.lineCap = "butt"), arrow(i, 0.17, 0.36, -0.2, 0.48, -0.2, 0.05, 0.22, -0.5))),
  "P-15a": (c) =>
    warning(c, (i) => {
      i.beginPath();
      i.moveTo(-0.7, 0.4);
      i.lineTo(-0.45, 0.4);
      i.bezierCurveTo(-0.25, 0.4, -0.2, 0.05, 0, 0.05);
      i.bezierCurveTo(0.2, 0.05, 0.25, 0.4, 0.45, 0.4);
      i.lineTo(0.7, 0.4);
      i.lineTo(0.7, 0.54);
      i.lineTo(-0.7, 0.54);
      i.fill();
    }),
  "P-17": (c) =>
    warning(c, (i) => {
      line(i, 0.12, -0.38, 0.5, -0.38, 0.2, -0.12, -0.1, -0.12, -0.5);
      line(i, 0.12, 0.38, 0.5, 0.38, 0.2, 0.12, -0.1, 0.12, -0.5);
    }),
  "P-20": (c) => warning(c, walker, 0.32),
  "P-21": (c) => warning(c, children, 0.32),
  "P-25": (c) =>
    warning(c, (i) => {
      arrow(i, 0.15, 0.34, 0.2, 0.5, 0.2, -0.36);
      arrow(i, 0.15, 0.34, -0.2, -0.36, -0.2, 0.5);
    }),
  "S-11": (c) => {
    board(c, 0.6, 0.6);
    c.strokeStyle = WHITE;
    arrow(c, 0.11, 0.24, 0, 0.23, 0, -0.24);
  },
  "S-13": (c) => {
    board(c, 0.6, 0.6);
    area(c, 0, -0.24, 0.26, 0.21, -0.26, 0.21);
    c.fillStyle = c.strokeStyle = BLACK;
    inside(c, 0, 0.055, 0.27, walker);
    for (const x of [-0.13, -0.045, 0.045, 0.13]) c.fillRect(x - 0.02, 0.18, 0.04, 0.02);
  },
  "S-15a": (c) => {
    board(c, 0.6, 0.6);
    c.fillRect(-0.045, -0.1, 0.09, 0.32);
    c.fillStyle = RED;
    c.fillRect(-0.16, -0.21, 0.32, 0.1);
  },
  "S-17": (c) => parking(c),
  "S-17-moto": (c) => {
    board(c, 0.6, 0.6);
    text(c, "P", -0.12, -0.09, 0.32);
    inside(c, 0.06, 0.1, 0.38, motorbike);
  },
  "S-17-bici": (c) => {
    board(c, 0.6, 0.6);
    text(c, "P", -0.12, -0.09, 0.32);
    inside(c, 0.06, 0.1, 0.38, bicycle);
  },
  "S-17-pmr": (c) => parking(c, wheelchair),
  "S-17-blava": (c) => parking(c, words("ZONA", "BLAVA")),
  "S-17-taxi": (c) => parking(c, words("TAXI")),
  "S-17-fira": (c) => parking(c, words("FIRA")),
  "S-17-fila": (c) => parking(c, words("EN", "FILERA")),
  "S-19": (c) => {
    board(c, 0.6, 0.9);
    c.beginPath();
    c.roundRect(-0.23, -0.33, 0.46, 0.5, 0.02);
    c.fill();
    c.fillStyle = BLACK;
    inside(c, 0, -0.07, 0.4, (i) => bus(i, WHITE));
    c.fillStyle = WHITE;
    text(c, "BUS", 0, 0.3, 0.17);
  },
  "S-28": residential,
  "S-29": (c) => {
    residential(c);
    c.strokeStyle = RED;
    line(c, 0.05, -0.41, 0.26, 0.41, -0.26);
  },
  "S-30": (c) => zone(c, false),
  "S-31": (c) => zone(c, true),
  "S-51": (c) => {
    board(c, 0.6, 0.6);
    inside(c, 0, -0.08, 0.44, (i) => bus(i, BLUE));
    text(c, "BUS", 0, 0.17, 0.17);
  },
  chevron: (c) => {
    flood(c, BLUE);
    c.fillStyle = WHITE;
    for (const x of [-0.6, -0.2, 0.2, 0.6])
      area(c, x - 0.13, 0, x + 0.03, -0.2, x + 0.15, -0.2, x - 0.01, 0, x + 0.15, 0.2, x + 0.03, 0.2);
  },
  gual: driveway,
  "+bus": (c) => note(c, "+bus", "EXCEPTE BUS"),
  "+veins": (c) => note(c, "+veins", "EXCEPTE VEÏNS", "I SERVEIS"),
  "+motos": (c) => note(c, "+motos", "MOTOS"),
  "+turismes": (c) => note(c, "+turismes", "TURISMES"),
  "+cyd": (c) => note(c, "+cyd", "EXCEPTE", "CÀRREGA I", "DESCÀRREGA"),
  "+ambulancia": (c) => note(c, "+ambulancia", "EXCEPTE", "AMBULÀNCIES"),
  "+pmr": (c) => note(c, "+pmr", "EXCEPTE PMR"),
  "+grua": (c) => {
    note(c, "+grua");
    c.fillStyle = c.strokeStyle = BLACK;
    inside(c, 0.13, 0.025, 0.2, car);
    inside(c, -0.13, 0, 0.25, truck);
    line(c, 0.014, -0.06, 0.02, -0.05, -0.065, 0.06, -0.04, 0.06, 0.01);
  },
  "+recordi": (c) => note(c, "+recordi", "RECORDI"),
};

// ---------------------------------------------------------------- direction panels

const BOARDS: Record<BoardKind, { ground: string; ink: string }> = {
  city: { ground: WHITE, ink: "#0d3f86" },
  industry: { ground: "#d9791c", ink: "#0d2f66" },
  grey: { ground: "#c9cccd", ink: "#1f2529" },
};
const TURN: Record<PanelArrow, number> = { up: 0, right: 90, left: -90, upLeft: -45, downRight: 135, bendLeft: 0 };
const ROADS: [RegExp, string][] = [
  [/^C-/, "#e08a1e"],
  [/./, "#e8c62a"],
];

function panel(c: Context, boards: Board[]): void {
  const { width, height, gap } = BOARD;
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
    c.restore();
  });
}

export interface PlateSheet {
  texture: CanvasTexture;
  /** By the number of a plate, which starts at 1: width, height and outline in metres. */
  sizes: Vector4[];
  /** Left, top, width and height in the sheet. */
  cells: Vector4[];
}

/** All plates in one picture. */
export async function plateSheet(): Promise<PlateSheet> {
  await loadLettering();
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = SIDE;
  const c = canvas.getContext("2d")!;
  c.fillStyle = GREY;
  c.fillRect(0, 0, SIDE, SIDE);
  const places = layOut(PLATES, SIDE, 340);
  const sizes = [new Vector4()];
  const cells = [new Vector4()];
  for (const code of PLATE_CODES) {
    const { width, height } = PLATES[code]!;
    const cell = places[code]!;
    c.save();
    c.beginPath();
    // Its colours go on a little beyond its edge, for the smaller versions of the picture.
    c.rect(cell.x - 4, cell.y - 4, cell.width + 8, cell.height + 8);
    c.clip();
    c.translate(cell.x + cell.width / 2, cell.y + cell.height / 2);
    c.scale(cell.width / width, cell.height / height);
    const boards = PANELS[code];
    if (boards) panel(c, boards);
    else ART[code]!(c);
    c.restore();
    sizes.push(new Vector4(width, height, shapeOf(code), 0));
    cells.push(new Vector4(cell.x / SIDE, cell.y / SIDE, cell.width / SIDE, cell.height / SIDE));
  }
  const texture = new CanvasTexture(canvas);
  texture.flipY = false;
  texture.anisotropy = 8;
  texture.colorSpace = SRGBColorSpace;
  return { texture, sizes, cells };
}
