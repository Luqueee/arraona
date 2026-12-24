import { useRadio } from "./store";

const WIDTH = 768;
const HEIGHT = 392;
const LEFT = 140;
const ROOM = WIDTH - LEFT - 40;

function fit(g: CanvasRenderingContext2D, text: string): string {
  if (g.measureText(text).width <= ROOM) return text;
  let end = text.length;
  while (end > 0 && g.measureText(`${text.slice(0, end).trimEnd()}…`).width > ROOM) end--;
  return `${text.slice(0, end).trimEnd()}…`;
}

/** At most two lines, broken between words. */
function wrap(g: CanvasRenderingContext2D, text: string): string[] {
  if (g.measureText(text).width <= ROOM) return [text];
  const words = text.split(/\s+/);
  let first = words.shift()!;
  while (words.length > 0 && g.measureText(`${first} ${words[0]}`).width <= ROOM) first += ` ${words.shift()}`;
  return words.length > 0 ? [fit(g, first), fit(g, words.join(" "))] : [fit(g, first)];
}

/** What is written on the display: whatever changes here calls for a redraw. */
function content() {
  const { on, station, status } = useRadio.getState();
  if (!on || !station) return { head: "RADIO", name: "Apagada", foot: "", live: false };
  const foot = status === "tuning" ? "Sintonizando…" : status === "failed" ? "Sin señal" : station.place;
  return { head: "RADIO EN DIRECTO", name: station.name, foot, live: status === "playing" };
}

/** Paints the display of the dashboard, 768 x 392 with its corner at the origin. */
export function drawRadioScreen(g: CanvasRenderingContext2D) {
  const { head, name, foot, live } = content();
  g.save();
  g.textAlign = "left";
  g.textBaseline = "alphabetic";
  g.fillStyle = "#05080b";
  g.fillRect(0, 0, WIDTH, HEIGHT);
  g.fillStyle = "#11191f";
  g.fillRect(0, 0, 96, HEIGHT);
  g.strokeStyle = "#8fa3ad";
  g.lineWidth = 5;
  for (let i = 0; i < 4; i++) {
    g.globalAlpha = i === 0 ? 1 : 0.4;
    g.beginPath();
    g.arc(48, 56 + i * 92, 15, 0, Math.PI * (i === 0 ? 2 : 1.5));
    g.stroke();
  }
  g.globalAlpha = 1;
  g.fillStyle = "#7d9099";
  g.font = "500 30px system-ui, sans-serif";
  g.fillText(head, LEFT, 72);
  g.font = "500 36px system-ui, sans-serif";
  g.fillText(fit(g, foot), LEFT, 290);

  g.fillStyle = "#eef4f6";
  g.font = "500 96px system-ui, sans-serif";
  if (g.measureText(name).width <= ROOM) g.fillText(name, LEFT, 190);
  else {
    g.font = "500 68px system-ui, sans-serif";
    wrap(g, name).forEach((line, i) => g.fillText(line, LEFT, 146 + i * 76));
  }

  g.fillStyle = "#22313a";
  g.fillRect(LEFT, 336, 580, 5);
  if (live) {
    g.fillStyle = "#e08a3c";
    g.fillRect(LEFT, 336, 580, 5);
  }
  g.restore();
}

/** Calls back whenever the display should be painted again. Returns the function that ends it. */
export function onRadioScreen(redraw: () => void): () => void {
  let shown = JSON.stringify(content());
  return useRadio.subscribe(() => {
    const next = JSON.stringify(content());
    if (next === shown) return;
    shown = next;
    redraw();
  });
}
