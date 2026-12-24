#!/usr/bin/env bun
import { capture, type View } from "@tools/screenshots/capture";

const view: View = {
  name: "fira-sabadell",
  eye: [846, 198, 33],
  target: [867, 272, 5],
  aerial: { eye: [818, 237, 195], target: [865, 282, 5] },
};
export default view;
if (import.meta.main) await capture([view]);
