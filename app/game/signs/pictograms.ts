// Our own drawings after the official figures. Each fills a square from (-0.5, -0.5) to (0.5, 0.5), y down.

type Context = CanvasRenderingContext2D;

/** Sheets use the lettering of the interface, which is free (SIL OFL) and close to that of the Spanish plates. */
const FAMILY = "Sofia Sans Semi Condensed";
export const lettering = (size: number) => `700 ${size}px "${FAMILY}", "Arial Narrow", sans-serif`;
export const loadLettering = () => document.fonts.load(lettering(40));

export function dot(c: Context, x: number, y: number, radius: number): void {
  c.beginPath();
  c.arc(x, y, radius, 0, Math.PI * 2);
  c.fill();
}

export function line(c: Context, width: number, ...points: number[]): void {
  c.lineWidth = width;
  c.lineJoin = c.lineCap = "round";
  c.beginPath();
  for (let i = 0; i < points.length; i += 2) c.lineTo(points[i]!, points[i + 1]!);
  c.stroke();
}

export function area(c: Context, ...points: number[]): void {
  c.beginPath();
  for (let i = 0; i < points.length; i += 2) c.lineTo(points[i]!, points[i + 1]!);
  c.closePath();
  c.fill();
}

/** A straight arrow with its head at the end. */
export function arrow(c: Context, width: number, head: number, ...points: number[]): void {
  const [x, y, fromX, fromY] = [points.at(-2)!, points.at(-1)!, points.at(-4)!, points.at(-3)!];
  const l = Math.hypot(x - fromX, y - fromY);
  const [dx, dy] = [(x - fromX) / l, (y - fromY) / l];
  c.lineCap = "butt";
  c.lineJoin = "miter";
  c.lineWidth = width;
  c.beginPath();
  for (let i = 0; i < points.length - 2; i += 2) c.lineTo(points[i]!, points[i + 1]!);
  c.lineTo(x - dx * head * 0.8, y - dy * head * 0.8);
  c.stroke();
  area(
    c,
    x,
    y,
    x - dx * head - dy * head * 0.72,
    y - dy * head + dx * head * 0.72,
    x - dx * head + dy * head * 0.72,
    y - dy * head - dx * head * 0.72,
  );
}

/** An arrow that turns: up, and then to the right. */
export function bend(c: Context, width: number, head: number): void {
  c.lineCap = "butt";
  c.lineWidth = width;
  c.beginPath();
  c.moveTo(-0.16, 0.4);
  c.lineTo(-0.16, 0.02);
  c.quadraticCurveTo(-0.16, -0.16, 0.02, -0.16);
  c.lineTo(0.34 - head * 0.8, -0.16);
  c.stroke();
  area(c, 0.34, -0.16, 0.34 - head, -0.16 - head * 0.72, 0.34 - head, -0.16 + head * 0.72);
}

export function walker(c: Context): void {
  dot(c, 0.03, -0.4, 0.075);
  line(c, 0.13, 0.02, -0.24, -0.02, 0.06);
  line(c, 0.075, 0.03, -0.26, 0.17, -0.12, 0.25, 0.02);
  line(c, 0.075, 0, -0.26, -0.13, -0.14, -0.18, 0.02);
  line(c, 0.09, 0, 0.06, 0.12, 0.23, 0.16, 0.45);
  line(c, 0.09, -0.03, 0.06, -0.08, 0.26, -0.22, 0.44);
}

export function children(c: Context): void {
  for (const [x, size] of [
    [-0.17, 0.92],
    [0.24, 0.72],
  ] as const) {
    c.save();
    c.translate(x, (0.45 * (1 - size)) as number);
    c.scale(size, size);
    walker(c);
    c.restore();
  }
}

export function bicycle(c: Context): void {
  c.lineWidth = 0.05;
  for (const x of [-0.27, 0.27]) {
    c.beginPath();
    c.arc(x, 0.16, 0.18, 0, Math.PI * 2);
    c.stroke();
  }
  line(c, 0.05, -0.27, 0.16, -0.13, -0.12, 0.15, -0.12, -0.02, 0.16, -0.27, 0.16);
  line(c, 0.05, -0.02, 0.16, -0.17, -0.22);
  line(c, 0.05, -0.25, -0.22, -0.09, -0.22);
  line(c, 0.05, 0.27, 0.16, 0.13, -0.24, 0.26, -0.26);
}

export function motorbike(c: Context): void {
  c.lineWidth = 0.07;
  for (const x of [-0.29, 0.29]) {
    c.beginPath();
    c.arc(x, 0.18, 0.145, 0, Math.PI * 2);
    c.stroke();
  }
  area(
    c,
    -0.4,
    -0.08,
    -0.14,
    -0.1,
    -0.02,
    -0.02,
    0.1,
    -0.12,
    0.2,
    -0.1,
    0.16,
    0.1,
    0.06,
    0.24,
    -0.16,
    0.24,
    -0.22,
    0.06,
  );
  line(c, 0.055, 0.29, 0.18, 0.15, -0.24, 0.04, -0.27);
}

export function bus(c: Context, hole: string): void {
  c.beginPath();
  c.roundRect(-0.46, -0.27, 0.92, 0.46, 0.05);
  c.fill();
  dot(c, -0.26, 0.2, 0.085);
  dot(c, 0.26, 0.2, 0.085);
  const ink = c.fillStyle;
  c.fillStyle = hole;
  for (let i = 0; i < 4; i++) c.fillRect(-0.4 + i * 0.165, -0.2, 0.135, 0.17);
  c.fillRect(0.27, -0.2, 0.12, 0.3);
  c.fillStyle = ink;
}

export function truck(c: Context): void {
  c.fillRect(-0.46, -0.24, 0.6, 0.38);
  area(c, 0.18, -0.12, 0.34, -0.12, 0.46, 0.02, 0.46, 0.14, 0.18, 0.14);
  for (const x of [-0.32, -0.08, 0.32]) dot(c, x, 0.17, 0.075);
}

export function car(c: Context): void {
  area(c, -0.46, 0.14, -0.46, -0.02, -0.3, -0.05, -0.18, -0.2, 0.14, -0.2, 0.27, -0.05, 0.44, -0.01, 0.46, 0.14);
  dot(c, -0.25, 0.15, 0.085);
  dot(c, 0.26, 0.15, 0.085);
}

export function wheelchair(c: Context): void {
  dot(c, -0.08, -0.4, 0.08);
  line(c, 0.09, -0.07, -0.26, -0.04, 0.04, 0.17, 0.04, 0.27, 0.32, 0.36, 0.29);
  line(c, 0.065, -0.05, -0.12, 0.15, -0.12);
  c.lineWidth = 0.075;
  c.beginPath();
  c.arc(-0.05, 0.16, 0.25, -Math.PI * 0.62, Math.PI * 0.12, true);
  c.stroke();
}

export function house(c: Context): void {
  area(c, -0.5, -0.02, -0.16, -0.36, 0.18, -0.02);
  c.fillRect(-0.4, -0.02, 0.48, 0.34);
}
