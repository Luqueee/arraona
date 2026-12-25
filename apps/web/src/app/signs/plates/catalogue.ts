import {
  area,
  arrow,
  bicycle,
  bus,
  car,
  children,
  dot,
  line,
  motorbike,
  truck,
  walker,
  wheelchair,
} from "../pictograms";
import {
  BLACK,
  BLUE,
  RED,
  WHITE,
  board,
  driveway,
  flood,
  forbidden,
  inside,
  limit,
  mandatory,
  mirrored,
  noParking,
  note,
  noTurn,
  parking,
  residential,
  right,
  text,
  warning,
  way,
  words,
  zone,
} from "./primitives";
import type { Context } from "./primitives";

export const ART: Record<string, (c: Context) => void> = {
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
