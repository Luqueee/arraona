#!/usr/bin/env bun
import { capture, type View } from "@tools/screenshots/capture";

const view: View = {
  name: "torre-millenium",
  eye: [-809, -768, 9],
  target: [-710, -781, 35],
  aerial: { eye: [-770, -768, 180], target: [-734, -803, 35] },
};
export default view;
if (import.meta.main) await capture([view]);
