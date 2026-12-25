import type { Page } from "playwright-core";
import { mkdir } from "node:fs/promises";
import { resolve, join } from "node:path";
import { ULTRA_SEED, captureUltra } from "../ultra-capture";
import { withDeadline } from "../benchmark-report";
import type { UltraScenario } from "../ultra-report";
type VisualStart = Awaited<ReturnType<typeof captureUltra>>["visualStart"];
export async function captureEvidence(
  page: Page,
  visualStart: VisualStart,
  output: string,
  run: { scenario: UltraScenario; iteration: number },
) {
  const { scenario, iteration } = run;
  const evidenceDir = `${resolve(output)}.evidence`;
  await mkdir(evidenceDir, { recursive: true });
  const visualEvidence = ["exterior", "rear", "cockpit"].map((view) =>
    join(evidenceDir, `${scenario}-${iteration + 1}-${view}.png`),
  );
  await withDeadline(async () => {
    await page.evaluate(
      async ({ position, heading, seed }) => {
        const api = window.__arraona!;
        api.startBenchmark!({ seed, inputs: [], checkpoints: [] });
        await api.teleport(position[0], position[2], heading);
        for (let i = 0; i < 30; i++) await new Promise(requestAnimationFrame);
      },
      { ...visualStart, seed: ULTRA_SEED },
    );
    const settle = async () => {
      await page.evaluate(async () => {
        for (let i = 0; i < 30; i++) {
          await new Promise(requestAnimationFrame);
          if (
            document.visibilityState !== "visible" ||
            !document.hasFocus() ||
            window.__arraona?.state().phase !== "playing"
          )
            throw new Error("Visual capture interrupted");
        }
      });
    };
    await settle();
    await page.screenshot({ path: visualEvidence[0] });
    await page.keyboard.down("KeyB");
    await settle();
    await page.screenshot({ path: visualEvidence[1] });
    await page.keyboard.up("KeyB");
    for (let i = 0; i < 3; i++) {
      await page.keyboard.press("KeyC");
      await settle();
    }
    await page.screenshot({ path: visualEvidence[2] });
  }, 30000);

  return visualEvidence;
}
