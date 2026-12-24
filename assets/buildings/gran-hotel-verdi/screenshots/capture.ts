#!/usr/bin/env bun
import { capture, type View } from "@tools/screenshots/capture";

const view: View = {
  name: "gran-hotel-verdi",
  eye: [-776, -834, 9],
  target: [-729, -844, 15],
  aerial: { eye: [-773, -848, 155], target: [-745, -874, 15] },
};
export default view;
if (import.meta.main) await capture([view]);
