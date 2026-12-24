#!/usr/bin/env bun
import { capture, type View } from "@tools/screenshots/capture";

const view: View = {
  name: "ajuntament-de-sabadell",
  eye: [190, 182, 12],
  target: [151, 202, 9],
  aerial: { eye: [166, 182, 105], target: [148, 209, 5] },
};
export default view;
if (import.meta.main) await capture([view]);
