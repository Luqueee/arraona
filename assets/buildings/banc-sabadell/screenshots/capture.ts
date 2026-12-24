#!/usr/bin/env bun
import { capture, type View } from "@tools/screenshots/capture";

const view: View = {
  name: "banc-sabadell",
  eye: [-704, -222, 6],
  target: [-646, -200, 12],
  aerial: { eye: [-675, -240, 190], target: [-637, -185, 10] },
};
export default view;
if (import.meta.main) await capture([view]);
