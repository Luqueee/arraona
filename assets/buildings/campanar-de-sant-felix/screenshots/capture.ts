#!/usr/bin/env bun
import { capture, type View } from "@tools/screenshots/capture";

const view: View = {
  name: "campanar-de-sant-felix",
  eye: [150, 180, 8],
  target: [121, 154, 20],
  aerial: { eye: [147, 177, 115], target: [121, 154, 18] },
};
export default view;
if (import.meta.main) await capture([view]);
