import { type CellId, cellCentre, HALF } from "@arraona/shared";
import { nearestStreet, placeOnRoad } from "~/shared/addresses";
import {
  type Chain,
  drawCells,
  drawingOf,
  joinStreets,
  type Label,
  MAP_FONT,
  mapFont,
  placeNames,
  placesOf,
} from "./city-map";
import { type MapFile, type OutlinesFile, OVERVIEW } from "@arraona/world";
import { type MapTheme, type ThemeId, THEMES } from "~/shared/map-theme";
import {
  type Answers,
  type Asked,
  type NameSheet,
  type Question,
  type Sprite,
  TILE,
  TILE_MARGIN,
} from "./map-protocol";

// Reads the map files of each cell the first time they are needed and draws tiles and names off the main thread.

const scope = self as unknown as {
  onmessage: (event: MessageEvent<Asked>) => void;
  postMessage: (message: unknown, transfer: Transferable[]) => void;
  fonts: FontFaceSet;
};

/** Files by address. A failure is not remembered, so the next question that needs one tries again. */
const files = new Map<string, Promise<unknown>>();
function load<T>(url: string, read: (response: Response) => Promise<T>): Promise<T> {
  let file = files.get(url) as Promise<T> | undefined;
  if (!file) {
    file = fetch(url).then((response) => {
      if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
      return read(response);
    });
    file.catch(() => files.delete(url));
    files.set(url, file);
  }
  return file;
}

const places = (ids: readonly CellId[]) =>
  Promise.all(
    ids.map((id) => load(`/world/cells/${id}/map.json`, async (file) => placesOf(id, (await file.json()) as MapFile))),
  );
/** Outlines take several megabytes per cell once ready to draw; those looked at longest ago go first. */
const MAX_DRAWINGS = 12;
const drawn = new Set<CellId>();
const outlinesOf = (id: CellId) => `/world/cells/${id}/outlines.json`;
const drawings = (ids: readonly CellId[]) => {
  for (const id of ids) {
    drawn.delete(id);
    drawn.add(id);
  }
  for (const id of drawn) {
    if (drawn.size <= MAX_DRAWINGS) break;
    drawn.delete(id);
    files.delete(outlinesOf(id));
  }
  return Promise.all(
    ids.map(async (id) => {
      const [{ streets }] = (await places([id])) as [Pick<MapFile, "streets">];
      return load(outlinesOf(id), async (file) => drawingOf(id, (await file.json()) as OutlinesFile, streets));
    }),
  );
};
const overviews = (ids: readonly CellId[], theme: ThemeId) =>
  Promise.all(
    ids.map((id) =>
      load(`/world/cells/${id}/${theme === "day" ? "overview" : "overview-night"}.webp`, async (file) => ({
        image: await createImageBitmap(await file.blob()),
        ...cellCentre(id),
      })),
    ),
  );

const measure = new OffscreenCanvas(1, 1).getContext("2d")!;
const widths = new Map<string, number>();
const font = new FontFace(MAP_FONT.family, `url("${MAP_FONT.url}")`, { weight: "700" })
  .load()
  .then((face) => scope.fonts.add(face))
  // Without it the names come out in the fallback typeface, measured in it too.
  .catch(() => undefined);

function widthOf(name: string): number {
  let width = widths.get(name);
  if (width === undefined) {
    measure.font = mapFont(100);
    widths.set(name, (width = measure.measureText(name).width / 100));
  }
  return width;
}

const MAX_JOINED = 8;
const joined = new Map<string, Chain[]>();
function chainsOf(ids: readonly CellId[], cells: Pick<MapFile, "streets">[]): Chain[] {
  const key = ids.join(" ");
  let chains = joined.get(key);
  if (!chains) {
    joined.set(key, (chains = joinStreets(cells.flatMap(({ streets }) => streets))));
    // Moving over the map goes through many sets of cells.
    if (joined.size > MAX_JOINED) joined.delete(joined.keys().next().value!);
  }
  return chains;
}

const answers: { [K in Question]: (asked: Asked<K>["about"]) => Promise<Answers[K]> } = {
  async tile({ cells: ids, theme, x, z, resolution }) {
    const side = TILE + 2 * TILE_MARGIN;
    const reach = side / resolution;
    const minX = x - TILE_MARGIN / resolution;
    const minZ = z - TILE_MARGIN / resolution;
    const canvas = new OffscreenCanvas(side, side);
    const ctx = canvas.getContext("2d", { alpha: false, willReadFrequently: true })!;
    ctx.fillStyle = THEMES[theme].outside;
    ctx.fillRect(0, 0, side, side);
    ctx.setTransform(resolution, 0, 0, resolution, -minX * resolution, -minZ * resolution);
    if (resolution > OVERVIEW.resolution)
      drawCells(ctx, await drawings(ids), THEMES[theme], resolution, minX, minZ, minX + reach, minZ + reach);
    else {
      ctx.imageSmoothingQuality = "high";
      const half = HALF + OVERVIEW.margin;
      for (const { image, x: middleX, z: middleZ } of await overviews(ids, theme))
        ctx.drawImage(image, middleX - half, middleZ - half, 2 * half, 2 * half);
    }
    return ctx.getImageData(0, 0, side, side);
  },

  async names({ cells: ids, theme, scale, fontPx, route, buildings }) {
    const [cells] = await Promise.all([places(ids), font]);
    const labels = placeNames({
      chains: chainsOf(ids, cells),
      landmarks: buildings ? cells.flatMap(({ landmarks }) => landmarks).sort((a, b) => b.area - a.area) : [],
      scale,
      fontPx,
      widthOf,
      route,
    });
    return drawSheet(labels, fontPx, THEMES[theme]);
  },

  async park({ cells: ids, x, z, street }) {
    return placeOnRoad(
      (await places(ids)).flatMap(({ streets }) => streets),
      x,
      z,
      street,
    );
  },

  async streets({ cells: ids, points }) {
    const streets = (await places(ids)).flatMap((cell) => cell.streets);
    return points.map(({ x, z }) => nearestStreet(streets, x, z, 25));
  },
};

/** Every name once, on one picture. */
function drawSheet(
  { streets, landmarks }: { streets: Label[]; landmarks: Label[] },
  fontPx: number,
  { text, halo, landmarkText }: MapTheme,
): NameSheet {
  const rowHeight = Math.ceil(fontPx * 1.5);
  const width = 2048;
  let x = 0;
  let row = 0;
  /** Gives each name its place on the picture. */
  const arrange = (labels: Label[]) => {
    const spots = new Map<string, Pick<Sprite, "sx" | "sy" | "sw">>();
    for (const { name } of labels) {
      if (spots.has(name)) continue;
      const sw = Math.ceil(widthOf(name) * fontPx + rowHeight * 0.4);
      if (x + sw > width) {
        x = 0;
        row++;
      }
      spots.set(name, { sx: x, sy: row * rowHeight, sw });
      x += sw;
    }
    return spots;
  };
  const streetSpots = arrange(streets);
  const landmarkSpots = arrange(landmarks);

  const canvas = new OffscreenCanvas(width, (row + 1) * rowHeight);
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  ctx.font = mapFont(fontPx);
  ctx.textBaseline = "middle";
  ctx.lineJoin = "round";
  ctx.lineWidth = fontPx * 0.3;
  ctx.strokeStyle = halo;
  const write = (spots: typeof streetSpots, fill: string) => {
    ctx.fillStyle = fill;
    for (const [name, { sx, sy }] of spots) {
      ctx.strokeText(name, sx + rowHeight * 0.2, sy + rowHeight / 2);
      ctx.fillText(name, sx + rowHeight * 0.2, sy + rowHeight / 2);
    }
  };
  write(streetSpots, text);
  write(landmarkSpots, landmarkText);

  const placed = (labels: Label[], spots: typeof streetSpots): Sprite[] =>
    labels.map(({ name, x: labelX, z, angle }) => ({ ...spots.get(name)!, x: labelX, z, angle }));
  return {
    image: ctx.getImageData(0, 0, canvas.width, canvas.height),
    rowHeight,
    sprites: [...placed(streets, streetSpots), ...placed(landmarks, landmarkSpots)],
  };
}

scope.onmessage = ({ data: { id, question, about } }) => {
  // The question picks the handler that its own `about` belongs to.
  const answer = answers[question] as (asked: unknown) => Promise<Answers[Question]>;
  answer(about).then(
    (result) => {
      const picture = result instanceof ImageData ? result : result !== null && "image" in result ? result.image : null;
      const transfer = picture ? [picture.data.buffer] : [];
      scope.postMessage({ id, result }, transfer);
    },
    (cause: unknown) => scope.postMessage({ id, error: String(cause) }, []),
  );
};
