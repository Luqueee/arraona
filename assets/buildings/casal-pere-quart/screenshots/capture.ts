#!/usr/bin/env bun
import { capture, type View } from "@tools/screenshots/capture";

const view: View = {
  name: "casal-pere-quart",
  eye: [277, 417, 4],
  target: [295, 426, 5],
  aerial: { eye: [274, 409, 85], target: [296, 426, 4] },
};
export default view;
if (import.meta.main) await capture([view]);
