#!/usr/bin/env bun
import { capture, type View } from "@tools/screenshots/capture";

const view: View = {
  name: "les-orenetes",
  eye: [-763, -413, 9],
  target: [-686, -438, 33],
  aerial: { eye: [-729, -409, 172], target: [-690, -442, 30] },
};
export default view;
if (import.meta.main) await capture([view]);
