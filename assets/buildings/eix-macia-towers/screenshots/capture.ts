#!/usr/bin/env bun
import { capture, type View } from "@tools/screenshots/capture";

const view: View = {
  name: "eix-macia-towers",
  eye: [-764, -476, 14],
  target: [-677, -517, 31],
  aerial: { eye: [-728, -468, 175], target: [-679, -517, 25] },
};
export default view;
if (import.meta.main) await capture([view]);
