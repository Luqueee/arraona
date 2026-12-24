#!/usr/bin/env bun
import { capture, type View } from "@tools/screenshots/capture";

const view: View = {
  name: "torre-de-l-aigua",
  eye: [496, -719, 17],
  target: [540, -765, 21],
  aerial: { eye: [529, -754, 153], target: [564, -789, 30] },
};
export default view;
if (import.meta.main) await capture([view]);
