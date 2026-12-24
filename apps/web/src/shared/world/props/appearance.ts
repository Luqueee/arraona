import type { PropType } from "@arraona/shared";
import { Color } from "three";

const CONTAINERS = ["#1d4f8c", "#d9a514", "#2c6b3c", "#5d6467"].map((c) => new Color(c));
const CANOPIES = ["#e6dcc6", "#8f2f2a", "#2f5145", "#d8d4cb"].map((c) => new Color(c));

export function itemModel(type: PropType, variant: number) {
  return type === "terrace_set" && variant === 4 ? "terrace_open" : type;
}

export function itemTint(type: PropType, variant: number) {
  const palette = type === "terrace_set" ? CANOPIES : CONTAINERS;
  return palette[variant % palette.length]!;
}
