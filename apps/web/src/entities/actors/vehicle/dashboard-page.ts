import { CanvasTexture, MathUtils, SRGBColorSpace } from "three";

export const DIAL_START = MathUtils.degToRad(130);
export const DIAL_SWEEP = MathUtils.degToRad(260);
export const MAX_BOOST = 1.2;

export const PAGE_WIDTH = 2048;
export const PAGE_HEIGHT = 1088;
/** Where the page holds what is written on the dashboard, by material: x, y, width, height in pixels. */
export const PAGE: Record<string, readonly [x: number, y: number, width: number, height: number]> = {
  gauge_speed: [0, 0, 680, 680],
  gauge_rpm: [684, 0, 680, 680],
  gauge_boost: [1368, 0, 680, 680],
  screen: [0, 690, 768, 392],
  gate: [772, 690, 392, 392],
};

/** A dial over the sweep of its needle, `minor` marks to each figure; those from `red` on are in red. */
function drawDial(
  g: CanvasRenderingContext2D,
  kind: string,
  figures: string[],
  { minor, size, unit, red }: { minor: number; size: number; unit: string; red: number },
) {
  const [x, y, width] = PAGE[kind]!;
  const half = width / 2;
  // The model's face reaches two hundredths past the scale.
  const r = half / 1.02;
  const marks = (figures.length - 1) * minor;
  g.save();
  g.translate(x + half, y + half);
  g.textAlign = "center";
  g.textBaseline = "middle";
  for (let i = 0; i <= marks; i++) {
    const major = i % minor === 0;
    const angle = -DIAL_START + (DIAL_SWEEP * i) / marks;
    g.save();
    g.rotate(angle);
    g.fillStyle = i < red ? "#f2f5f8" : "#ff4a1c";
    const w = r * (major ? 0.036 : 0.02);
    g.fillRect(-w / 2, -r * 0.97, w, r * (major ? 0.13 : 0.07));
    g.restore();
    if (!major) continue;
    const figure = figures[i / minor]!;
    const at = r * (figure.length === 1 ? 0.67 : 0.63);
    g.fillStyle = "#f2f5f8";
    g.font = `600 ${size * r}px system-ui, sans-serif`;
    g.fillText(figure, Math.sin(angle) * at, -Math.cos(angle) * at);
  }
  g.fillStyle = "#b9c2ca";
  g.font = `500 ${0.17 * r}px system-ui, sans-serif`;
  g.fillText(unit, 0, r * 0.45);
  g.restore();
}

/** The gate engraved on top of the gear knob: two gears to a slot, reverse in the last one. */
function drawGate(g: CanvasRenderingContext2D, gears: number) {
  const [x, y, size] = PAGE.gate!;
  const slots = Math.floor(gears / 2) + 1;
  const pitch = size * 0.19;
  const reach = size * 0.17;
  const left = (-(slots - 1) / 2) * pitch;
  g.save();
  g.translate(x + size / 2, y + size / 2);
  g.strokeStyle = g.fillStyle = "#e6e9ec";
  g.lineWidth = size * 0.022;
  g.lineCap = "round";
  g.font = `700 ${size * 0.125}px system-ui, sans-serif`;
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.beginPath();
  g.moveTo(left, 0);
  g.lineTo(-left, 0);
  for (let gear = 1; gear <= gears + 1; gear++) {
    // An even number of gears leaves the last slot to reverse alone, at the back.
    const last = gear > gears;
    const at = left + (last ? slots - 1 : Math.floor((gear - 1) / 2)) * pitch;
    const side = last || gear % 2 === 0 ? 1 : -1;
    g.moveTo(at, 0);
    g.lineTo(at, side * reach);
    g.fillText(last ? "R" : `${gear}`, at, side * (reach + size * 0.1));
  }
  g.stroke();
  g.restore();
}

/** Everything written in the cabin but the radio's display. */
export function dashboardPage({ maxKmh, maxRpm, gears }: { maxKmh: number; maxRpm: number; gears: number }) {
  const canvas = document.createElement("canvas");
  canvas.width = PAGE_WIDTH;
  canvas.height = PAGE_HEIGHT;
  const g = canvas.getContext("2d")!;
  g.fillStyle = "#0a0b0c";
  g.fillRect(0, 0, PAGE_WIDTH, PAGE_HEIGHT);
  const step = maxKmh > 220 ? 40 : 20;
  const scale = (count: number, figure: (i: number) => string) =>
    Array.from({ length: count + 1 }, (_, i) => figure(i));
  drawDial(
    g,
    "gauge_speed",
    scale(maxKmh / step, (i) => `${i * step}`),
    { minor: step / 10, size: step > 20 ? 0.185 : 0.155, unit: "km/h", red: Infinity },
  );
  drawDial(g, "gauge_rpm", scale(maxRpm / 1000, String), {
    minor: 2,
    size: 0.27,
    unit: "x1000",
    red: maxRpm / 500 - 2,
  });
  drawDial(
    g,
    "gauge_boost",
    scale(3, (i) => (i ? ((i * MAX_BOOST) / 3).toFixed(1) : "0")),
    { minor: 2, size: 0.21, unit: "bar", red: 6 },
  );
  drawGate(g, gears);
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.flipY = false;
  texture.anisotropy = 8;
  return texture;
}
