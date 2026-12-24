#!/usr/bin/env bun
import { capture, type View } from "@tools/screenshots/capture";

const view: View = {
  name: "mercat-central-de-sabadell",
  eye: [-95, 47, 16],
  target: [-137, 96, 7],
  aerial: { eye: [-102, 59, 175], target: [-139, 99, 7] },
};
export default view;
if (import.meta.main) await capture([view]);
