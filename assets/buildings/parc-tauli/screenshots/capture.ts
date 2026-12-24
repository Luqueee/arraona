#!/usr/bin/env bun
import { capture, type View } from "@tools/screenshots/capture";

const view: View = {
  name: "parc-tauli",
  eye: [223, -904, 11],
  target: [266, -972, 8],
  aerial: { eye: [224, -950, 158], target: [265, -989, 15] },
};
export default view;
if (import.meta.main) await capture([view]);
