import { capture, type View } from "./capture";

const views: View[] = [];
const buildings = `${import.meta.dir}/../../assets/buildings`;
for (const file of new Bun.Glob("*/screenshots/capture.ts").scanSync(buildings)) {
  if (!Bun.argv[2] || file === `${Bun.argv[2]}/screenshots/capture.ts`) {
    views.push((await import(`${buildings}/${file}`)).default);
  }
}
if (!views.length) throw new Error("Unknown building: " + Bun.argv[2]);
await capture(views);
