import { playerMarkers, useRace } from "../../game/multiplayer/client";
import { useSocial } from "../../game/multiplayer/social";
import { whereabouts } from "../../game/state";
import { drawMark, type Marks } from "../marks";

const labels = new Float32Array(200);

export function drawOnline(
  ctx: CanvasRenderingContext2D,
  marks: Marks,
  x: number,
  z: number,
  heading: number,
  scale: number,
  cx: number,
  cy: number,
  unit: number,
  mini: boolean,
) {
  const { online } = useRace.getState();
  if (!online) return;
  const [px, , pz] = whereabouts();
  const cos = Math.cos(heading),
    sin = Math.sin(heading);
  const width = ctx.canvas.width / unit,
    height = ctx.canvas.height / unit;
  const ox = cx / unit,
    oy = cy / unit;
  let count = 0;
  ctx.save();
  ctx.font = "bold 11px system-ui";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  const badge = (text: string, left: number, top: number, size: number) => {
    ctx.setTransform(unit, 0, 0, unit, left * unit, top * unit);
    ctx.fillStyle = "#08563f";
    ctx.beginPath();
    ctx.roundRect(-size / 2, -9, size, 18, 7);
    ctx.fill();
    ctx.fillStyle = "white";
    ctx.fillText(text, 0, 0, size - 8);
  };
  if (mini) badge(`${online} en línea`, 45, 17, 74);
  const players = useSocial.getState().players;
  for (const [id, peer] of playerMarkers) {
    const dx = (((peer.x - x) * cos - (peer.z - z) * sin) * scale) / unit;
    const dy = (((peer.x - x) * sin + (peer.z - z) * cos) * scale) / unit;
    // Intersect the bearing with the viewport rather than snapping distant cars to a corner.
    const ratio = Math.max(
      1,
      Math.abs(dx) / (dx < 0 ? ox - 16 : width - ox - 16),
      Math.abs(dy) / (dy < 0 ? oy - 16 : height - oy - 16),
    );
    const left = ox + dx / ratio,
      top = oy + dy / ratio;
    const angle = ratio > 1 ? Math.atan2(dx, -dy) : heading - peer.heading;
    drawMark(ctx, marks.arrow, left * unit, top * unit, angle, unit, "#00975e", "white");
    const lx = Math.max(56, Math.min(width - 56, left));
    const ly = top < 35 || (top > oy && top < height - 35) ? top + 22 : top - 22;
    let overlaps = false;
    for (let i = 0; i < count; i += 2) {
      if (Math.abs(labels[i]! - lx) < 108 && Math.abs(labels[i + 1]! - ly) < 20) {
        overlaps = true;
        break;
      }
    }
    if (overlaps) continue;
    labels[count++] = lx;
    labels[count++] = ly;
    const distance = Math.round(Math.hypot(peer.x - px, peer.z - pz));
    badge(`${players.find((player) => player.id === id)?.name ?? peer.name} · ${distance} m`, lx, ly, 104);
  }
  ctx.restore();
}
