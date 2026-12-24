#!/usr/bin/env bun
import { capture, type View } from "@tools/screenshots/capture";

const view: View = {
  name: "parc-catalunya",
  eye: [-721, -276, 2.6],
  target: [-746, -289, 2],
  aerial: { eye: [-704, -248, 175], target: [-747, -287, 2] },
};
export default view;
if (import.meta.main) await capture([view]);
