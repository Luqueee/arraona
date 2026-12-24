import { useEffect, useRef, useState } from "react";
import type { DrivingEvent } from "../game/contracts";
import { readRecord } from "../game/player/records";
import { useGame } from "../game/state";
import { useCells } from "../game/world/cells";
import type { View } from "./map/cityMap";
import { formatLength, formatTime, MEDAL_NAMES, MEDALS, medalFor } from "./events";
import { cellsIn, drawPlan, onTile } from "./map/mapClient";
import { drawNames, type Names, requestNames } from "./map/mapNames";
import { PLAYER, ROUTE, themeAt } from "./map/mapTheme";
import { buildMarks, buildRoute, drawMark, strokeRoute } from "./marks";
import { Prompt } from "./pad/PadGlyph";
import { Spool } from "./hud/Spool";

const KINDS: { kind: DrivingEvent["kind"]; title: string }[] = [
  { kind: "circuit", title: "Circuitos" },
  { kind: "sprint", title: "Esprints" },
  { kind: "delivery", title: "Repartos" },
];

function RouteMap({ event }: { event: DrivingEvent }) {
  const theme = useGame((state) => themeAt(state.timeOfDay));
  const canvas = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const element = canvas.current!;
    const ctx = element.getContext("2d", { alpha: false })!;
    const route = buildRoute(event);
    const marks = buildMarks();
    let minX = Infinity;
    let minZ = Infinity;
    let maxX = -Infinity;
    let maxZ = -Infinity;
    for (let i = 0; i < event.path.length; i += 2) {
      minX = Math.min(minX, event.path[i]!);
      maxX = Math.max(maxX, event.path[i]!);
      minZ = Math.min(minZ, event.path[i + 1]!);
      maxZ = Math.max(maxZ, event.path[i + 1]!);
    }

    const view: View = { x: (minX + maxX) / 2, z: (minZ + maxZ) / 2, scale: 0 };
    let dpr = 1;
    let remPx = 16;
    let names: Names | null = null;
    let current = true;

    const resize = () => {
      dpr = Math.min(2, window.devicePixelRatio);
      remPx = Number.parseFloat(getComputedStyle(document.documentElement).fontSize);
      const width = element.clientWidth;
      const height = element.clientHeight;
      element.width = Math.round(width * dpr);
      element.height = Math.round(height * dpr);
      const margin = 2.2 * remPx;
      const scale = Math.min(4, (width - 2 * margin) / (maxX - minX), (height - 2 * margin) / (maxZ - minZ));
      view.scale = scale;
      draw();
      const reachX = width / 2 / scale;
      const reachZ = height / 2 / scale;
      const cells = cellsIn(view.x - reachX, view.z - reachZ, view.x + reachX, view.z + reachZ);
      const about = {
        cells,
        theme: theme.id,
        scale: scale * dpr,
        fontPx: 0.72 * remPx * dpr,
        route: route.points,
        buildings: false,
      };
      requestNames(about).then(
        (placed) => {
          if (!current || view.scale !== scale) {
            placed.image.close();
            return;
          }
          names?.image.close();
          names = placed;
          draw();
        },
        // The route on a plan without names still tells where it goes.
        () => {},
      );
    };

    const draw = () => {
      drawPlan(ctx, theme, view, dpr, (scale) => strokeRoute(ctx, route, scale, 0.4 * remPx * dpr));
      const { width, height } = element;
      const s = view.scale * dpr;
      if (names) drawNames(ctx, names, view.x, view.z, 0, s, width / 2, height / 2, Math.hypot(width, height) / 2 / s);

      const mark = (remPx * dpr) / 16;
      const place = (shape: Path2D, x: number, z: number, angle: number, size: number, fill: string, edge: string) =>
        drawMark(
          ctx,
          shape,
          element.width / 2 + (x - view.x) * view.scale * dpr,
          element.height / 2 + (z - view.z) * view.scale * dpr,
          angle,
          size,
          fill,
          edge,
        );
      const last = event.checkpoints.length - 1;
      event.checkpoints.forEach(({ x, z }, i) => {
        if (i === last) place(marks.button, x, z, 0, mark * 1.15, ROUTE, "#fff");
        else place(marks.button, x, z, 0, mark * 0.62, "#fff", ROUTE);
      });
      const { x, z, heading } = event.start;
      place(marks.arrow, x, z, -heading, mark * 1.1, PLAYER, "#fff");
    };

    const observer = new ResizeObserver(resize);
    observer.observe(element);
    const stopTiles = onTile(draw);
    return () => {
      current = false;
      names?.image.close();
      observer.disconnect();
      stopTiles();
    };
  }, [event, theme]);

  return (
    <canvas ref={canvas} className="route-map" role="img" aria-label={`Recorrido de ${event.name} sobre el plano`} />
  );
}

export function Trials({ onStart }: { onStart: (eventId: string) => void }) {
  const events = useCells((state) => state.events);
  const eventId = useGame((state) => state.eventId);
  const [selected, setSelected] = useState(eventId ?? events[0]!.id);
  const [records] = useState(() => new Map(events.map(({ id }) => [id, readRecord(id)?.time ?? null])));
  const event = events.find(({ id }) => id === selected)!;
  const record = records.get(event.id) ?? null;
  const earned = record === null ? null : medalFor(event, record);

  return (
    <form
      className="trials"
      onSubmit={(submit) => {
        submit.preventDefault();
        onStart(event.id);
      }}
    >
      <div className="trials-list">
        {KINDS.map(({ kind, title }) => (
          <fieldset key={kind}>
            <legend>{title}</legend>
            {events
              .filter((entry) => entry.kind === kind)
              .map((entry) => {
                const time = records.get(entry.id) ?? null;
                const medal = time === null ? null : medalFor(entry, time);
                return (
                  <label key={entry.id} className="trial">
                    <input
                      type="radio"
                      name="trial"
                      value={entry.id}
                      checked={entry === event}
                      data-autofocus={entry === event || undefined}
                      onChange={() => setSelected(entry.id)}
                    />
                    <Spool medal={medal} className="trial-spool" />
                    <span className="trial-name">{entry.name}</span>
                    <span className="trial-time">{time === null ? "Sin marca" : formatTime(time)}</span>
                  </label>
                );
              })}
          </fieldset>
        ))}
      </div>

      <section className="trial-detail" aria-live="polite">
        <RouteMap event={event} />
        <h3>{event.name}</h3>
        <p className="trial-facts">
          {formatLength(event.length)}
          {event.kind === "circuit" && ` · ${event.laps} ${event.laps === 1 ? "vuelta" : "vueltas"}`}
          {event.kind === "delivery"
            ? ` · ${event.checkpoints.length} entregas, por donde quieras`
            : ` · ${event.checkpoints.length} controles`}
        </p>
        <ul className="medals">
          {MEDALS.map((medal) => (
            <li key={medal} data-earned={medal === earned || undefined}>
              <Spool medal={medal} className="medal-spool" />
              <span>{MEDAL_NAMES[medal]}</span>
              <b>{formatTime(event.medals[medal])}</b>
              {medal === earned && <em>Tuya</em>}
            </li>
          ))}
        </ul>
        <footer>
          <p>
            Tu mejor marca
            <b>{record === null ? "Aún no la has corrido" : formatTime(record)}</b>
          </p>
          <button type="submit" className="button button-main">
            Empezar <Prompt keys="Intro" pad="cross" />
          </button>
        </footer>
      </section>
    </form>
  );
}
