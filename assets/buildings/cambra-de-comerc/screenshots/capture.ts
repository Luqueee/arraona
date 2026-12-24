#!/usr/bin/env bun
import { capture, type View } from "@tools/screenshots/capture";

const view: View = {
  name: "cambra-de-comerc",
  eye: [-780, -766, 13],
  target: [-796, -809, 16],
  aerial: { eye: [-775, -785, 120], target: [-797, -814, 12] },
};
export default view;
if (import.meta.main) await capture([view]);
