import type { Distribution } from "./frame-stats";

export type GpuReport = {
  available: boolean;
  pending: number;
  discarded: number;
  omitted: number;
  ms: Distribution;
};
