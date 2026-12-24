#!/usr/bin/env bun
import { capture, type View } from "@tools/screenshots/capture";

const view: View = {
  name: "teatre-principal-de-sabadell",
  eye: [136, 293, 4],
  target: [115, 294, 6],
  aerial: { eye: [145, 275, 112], target: [113, 294, 5] },
};
export default view;
if (import.meta.main) await capture([view]);
