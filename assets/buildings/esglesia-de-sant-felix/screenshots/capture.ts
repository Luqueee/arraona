#!/usr/bin/env bun
import { capture, type View } from "@tools/screenshots/capture";

const view: View = {
  name: "esglesia-de-sant-felix",
  eye: [66, 194, 44],
  target: [109, 153, 13],
  aerial: { eye: [76, 195, 160], target: [109, 157, 10] },
};
export default view;
if (import.meta.main) await capture([view]);
