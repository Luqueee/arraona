import { chromium } from "playwright-core";
import { mkdir } from "node:fs/promises";
import { resolve } from "node:path";

/** World x, z and metres above ground at the camera. */
type Point = [number, number, number];
interface Angle {
  eye: Point;
  target: Point;
}

export interface View extends Angle {
  name: string;
  aerial: Angle;
}

export async function capture(views: View[]) {
  const root = resolve(import.meta.dir, "../..");
  const url = process.env.ARRAONA_URL;
  if (!url && !(await Bun.file(root + "/build/client/index.html").exists()))
    throw new Error("Run bun run build or set ARRAONA_URL");
  const server = url
    ? null
    : Bun.spawn([process.execPath, "tools/play.ts", "build/client", "0"], { cwd: root, stdout: "pipe" });
  try {
    const address =
      url ||
      new TextDecoder()
        .decode((await server!.stdout.getReader().read()).value)
        .split(" ")
        .at(-1)!
        .trim();
    const browser = await chromium.launch({
      channel: "chrome",
      args: ["--enable-unsafe-swiftshader", "--autoplay-policy=no-user-gesture-required"],
    });
    try {
      const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
      page.setDefaultTimeout(90000);
      page.on("pageerror", (error) => console.error(error.message));
      await page.goto(address);
      await page.getByText("Conducir", { exact: true }).first().click();
      await page.waitForFunction(
        () => window.__arraona && (window.__arraona.state() as { phase: string }).phase === "playing",
      );
      for (const { name, aerial, ...overview } of views) {
        const folder = resolve(root, "assets/buildings", name, "screenshots/game");
        await mkdir(folder, { recursive: true });
        await page.evaluate(async ({ eye: [x, z], target }) => {
          await window.__arraona!.teleport(x, z, Math.atan2(x - target[0], z - target[1]));
        }, overview);
        for (const [label, angle] of Object.entries({ overview, aerial })) {
          await page.evaluate(async ({ eye, target }) => {
            await window.__arraona!.frame(...eye, ...target);
            for (let i = 0; i < 8; i++) await new Promise(requestAnimationFrame);
          }, angle);
          await page.screenshot({ path: `${folder}/${label}.jpg`, quality: 95 });
        }
        console.log(name);
      }
    } finally {
      await browser.close();
    }
  } finally {
    server?.kill();
  }
}
