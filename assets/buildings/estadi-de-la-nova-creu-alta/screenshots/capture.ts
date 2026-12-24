#!/usr/bin/env bun
import { capture, type View } from "@tools/screenshots/capture";

const view: View = {
  name: "estadi-de-la-nova-creu-alta",
  eye: [-1306, -618, 90],
  target: [-1222, -730, 0],
  aerial: { eye: [-1300, -650, 310], target: [-1225, -731, 5] },
};
export default view;
if (import.meta.main) await capture([view]);
