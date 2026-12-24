#!/usr/bin/env bun
import { capture, type View } from "@tools/screenshots/capture";

const view: View = {
  name: "el-corte-ingles",
  eye: [-784, -712, 7],
  target: [-708, -715, 16],
  aerial: { eye: [-728, -765, 210], target: [-674, -713, 14] },
};
export default view;
if (import.meta.main) await capture([view]);
