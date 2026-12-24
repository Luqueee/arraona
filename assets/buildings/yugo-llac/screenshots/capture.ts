#!/usr/bin/env bun
import { capture, type View } from "@tools/screenshots/capture";

const view: View = {
  name: "yugo-llac",
  eye: [-748, -363, 8],
  target: [-685, -388, 16],
  aerial: { eye: [-737, -347, 180], target: [-695, -383, 17] },
};
export default view;
if (import.meta.main) await capture([view]);
