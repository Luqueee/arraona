#!/usr/bin/env bun
import { capture, type View } from "@tools/screenshots/capture";

const view: View = {
  name: "hotel-sabadell",
  eye: [-716, -245, 7],
  target: [-769, -199, 15],
  aerial: { eye: [-754, -237, 175], target: [-792, -195, 14] },
};
export default view;
if (import.meta.main) await capture([view]);
