import { mkdir, rename } from "node:fs/promises";
import { resolve } from "node:path";
import { chromium, type Browser, type Page } from "playwright-core";
import { CAR_COPY, CAR_IDS } from "../../apps/web/src/entities/vehicle";
import catalog from "../../public/race-cars/cars.json";

const root = resolve(import.meta.dir, "../..");
const vehicles = resolve(root, "assets/vehicles");
const cars = [
  ...CAR_IDS.map((id) => ({ id, name: CAR_COPY[id].name, model: `/models/${id === "garbi" ? "garbi" : "car"}.glb` })),
  ...catalog,
];
const views = ["cockpit", "passenger", "rear", "side", "front", "bonnet"] as const;
type View = (typeof views)[number];

interface CaptureCar {
  id: string;
  name: string;
  model: string;
  rightHandDrive?: boolean;
}

async function selectCar(page: Page, url: string, { name, model }: CaptureCar, errors: string[]) {
  await page.route("**:2567/**", (route) => route.abort());
  await page.routeWebSocket(/:2567\//, (socket) => socket.close());
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.text().includes("Shader Error")) errors.push(message.text());
  });
  await page.goto(new URL("/?pista", url).href);
  await page.getByText("Coche", { exact: true }).first().click();
  await page.getByRole("radio", { name, exact: true }).check();
  await page.keyboard.press("Escape");
  await page.getByText("Conducir", { exact: true }).first().click();
  await page.waitForFunction((path) => {
    const state = window.__arraona?.state();
    return state?.phase === "playing" && state.carModel === path;
  }, model);
}

async function captureViews(page: Page, { id, rightHandDrive }: CaptureCar) {
  const frames = (count: number) =>
    page.evaluate(async (n) => {
      for (let i = 0; i < n; i++) await new Promise(requestAnimationFrame);
    }, count);
  const shots = new Map<View, Buffer>();
  const shot = async (view: View) => {
    await frames(4);
    const image = await page.screenshot({ type: "jpeg", quality: 94 });
    for (const [other, previous] of shots) {
      if (image.equals(previous)) throw new Error(`${id}: ${view} matches ${other}`);
    }
    shots.set(view, image);
  };
  const next = () => page.evaluate(() => window.__arraona!.input({ view: true }, 0.05));
  await page.evaluate(() => window.__arraona!.input({}, 1));
  await shot("rear");
  await page.keyboard.down("b");
  await page.waitForFunction(() => Math.abs(window.__arraona!.state().viewHeading) > 3);
  await shot("front");
  await page.keyboard.up("b");
  await frames(3);
  await page.evaluate(() => window.__arraona!.input({ lookX: Math.PI }, 0.5));
  await shot("side");
  await next();
  await next();
  await shot("bonnet");
  await next();
  await shot("cockpit");
  await page.evaluate((lookX) => window.__arraona!.input({ lookX, lookY: -0.32 }, 0.5), rightHandDrive ? 1.65 : -1.65);
  await shot("passenger");
  return shots;
}

async function photograph(browser: Browser, url: string, directory: string, car: CaptureCar) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 810 }, deviceScaleFactor: 1 });
  const { id, name } = car;
  const folder = resolve(directory, id, "screenshots/game");
  const errors: string[] = [];
  try {
    await selectCar(page, url, car, errors);
    const shots = await captureViews(page, car);
    if (errors.length || shots.size !== views.length) throw new Error(`${id}: ${errors.join("\n") || "Missing views"}`);
    await mkdir(folder, { recursive: true });
    for (const [view, image] of shots) {
      const target = `${folder}/${view}.jpg`;
      await Bun.write(`${target}.tmp`, image);
      await rename(`${target}.tmp`, target);
    }
    console.log(`${name}: ${shots.size} views`);
  } finally {
    await page.close();
  }
}

async function gallery(directory: string, collection: CaptureCar[]) {
  const sections: string[] = [];
  for (const { id, name } of collection) {
    if (!(await Bun.file(`${directory}/${id}/screenshots/game/cockpit.jpg`).exists())) continue;
    const photos = views.map((view) => {
      const path = `${id}/screenshots/game/${view}.jpg`;
      return `<a href="${path}"><img loading="lazy" src="${path}" alt="${view}">${view}</a>`;
    });
    sections.push(`<section id="${id}"><h2>${name}</h2><div>${photos.join("")}</div></section>`);
  }
  await Bun.write(
    `${directory}/screenshots.html`,
    `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Arraona · Garage</title>
<style>body{background:#121519;color:white;font:16px system-ui;margin:4vw}div{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,360px),1fr));gap:16px}a{color:#bedbff;text-transform:capitalize}img{width:100%;aspect-ratio:16/9;display:block;margin-bottom:6px}section{margin-bottom:4rem}</style><h1>Arraona · Garage</h1>${sections.join("")}`,
  );
}

async function startTrack() {
  const build = Bun.spawn(["bun", "run", "build"], {
    cwd: resolve(root, "apps/web"),
    env: { ...process.env, ARRAONA_CAR_CAPTURE: "1" },
    stdout: "inherit",
  });
  if (await build.exited) throw new Error("Track build failed");
  const client = `${root}/apps/web/build/car-capture/client`;
  return Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(request) {
      const { pathname } = new URL(request.url);
      const file = Bun.file(client + (pathname === "/" ? "/index.html" : pathname));
      if (await file.exists()) return new Response(file);
      const asset = Bun.file(`${root}/public${pathname}`);
      return (await asset.exists()) ? new Response(asset) : new Response(null, { status: 404 });
    },
  });
}

function selectCars(collection: CaptureCar[], id?: string) {
  if (!id) return collection;
  const selected = collection.filter((car) => car.id === id);
  if (!selected.length) throw new Error(`Unknown car: ${id}`);
  return selected;
}

export async function captureCars(id?: string, local?: { cars: CaptureCar[]; url: string }) {
  const collection = local?.cars ?? cars;
  const directory = local ? resolve(root, "mods") : vehicles;
  const selected = selectCars(collection, id);
  const url = local?.url ?? process.env.ARRAONA_URL;
  const server = url ? null : await startTrack();
  try {
    const address = server ? server.url.href : url!;
    const browser = await chromium.launch({ channel: "chrome", headless: true });
    try {
      for (const car of selected) await photograph(browser, address, directory, car);
      await gallery(directory, collection);
    } finally {
      await browser.close();
    }
  } finally {
    server?.stop(true);
  }
}

if (import.meta.main) await captureCars(Bun.argv[2]);
