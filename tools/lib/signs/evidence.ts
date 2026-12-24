import { ORIGIN } from "../../../app/game/contracts";
import type { Found } from "./mapillary";
import { NOT_A_PLATE } from "./surveyed";

/** A plate somebody has photographed, in map coordinates. */
export interface Seen {
  code: string;
  x: number;
  z: number;
  /** Where its front looks to. */
  fx: number;
  fz: number;
  last: string;
  images: number;
}

const CODES: [RegExp, string][] = [
  [/^regulatory--stop--/, "R-2"],
  [/^regulatory--yield--/, "R-1"],
  [/^regulatory--no-entry--/, "R-101"],
  [/^regulatory--road-closed-to-vehicles--/, "R-100"],
  [/^regulatory--maximum-speed-limit-20--/, "R-301-20"],
  [/^regulatory--maximum-speed-limit-30--/, "R-301-30"],
  [/^regulatory--maximum-speed-limit-40--/, "R-301-40"],
  [/^regulatory--maximum-speed-limit-50--/, "R-301-50"],
  [/^regulatory--maximum-speed-limit-60--/, "R-301-60"],
  [/^regulatory--maximum-speed-limit-70--/, "R-301-70"],
  [/^regulatory--maximum-speed-limit-80--/, "R-301-80"],
  [/^regulatory--no-right-turn--/, "R-302"],
  [/^regulatory--no-left-turn--/, "R-303"],
  [/^regulatory--no-u-turn--/, "R-304"],
  [/^regulatory--no-stopping--/, "R-307"],
  [/^regulatory--no-parking--/, "R-308"],
  [/^regulatory--turn-right--/, "R-400a"],
  [/^regulatory--turn-left--/, "R-400b"],
  [/^regulatory--go-straight--/, "R-400c"],
  [/^regulatory--keep-right--/, "R-401a"],
  [/^regulatory--roundabout--/, "R-402"],
  [/^regulatory--go-straight-or-turn-right--/, "R-403a"],
  [/^regulatory--go-straight-or-turn-left--/, "R-403b"],
  [/^regulatory--give-way-to-oncoming-traffic--/, "R-5"],
  [/^regulatory--priority-over-oncoming-vehicles--/, "R-6"],
  [/^regulatory--length-limit--/, "R-203"],
  [/^warning--traffic-signals--/, "P-3"],
  [/^warning--curve-right--/, "P-13a"],
  [/^warning--road-bump--/, "P-15a"],
  [/^warning--road-narrows/, "P-17"],
  [/^warning--pedestrians-crossing--/, "P-20"],
  [/^warning--children--/, "P-21"],
  [/^warning--two-way-traffic--/, "P-25"],
  [/^information--pedestrians-crossing--/, "S-13"],
  [/^information--living-street--/, "S-28"],
  [/^information--end-of-living-street--/, "S-29"],
  [/^information--dead-end--/, "S-15a"],
  [/^information--parking--g1/, "S-17"],
  [/^complementary--chevron-/, "chevron"],
];

/** The same plate found twice: positions are some metres off, from one photograph to the next too. */
const SAME = { distance: 9, cos: Math.cos((50 * Math.PI) / 180) };

/** Plates in the finds of Mapillary, each once, the newest first. */
export function platesSeen(found: Found[]): Seen[] {
  const all = found
    .flatMap((f): Seen[] => {
      const code = CODES.find(([re]) => re.test(f.value))?.[1];
      const [x, z] = [f.e - ORIGIN.e, ORIGIN.n - f.n];
      if (!code || f.bearing === null) return [];
      if (NOT_A_PLATE.some((n) => n.value.test(f.value) && Math.hypot(n.x - x, n.z - z) < 2.5)) return [];
      const turn = (f.bearing * Math.PI) / 180;
      return [{ code, x, z, fx: Math.sin(turn), fz: -Math.cos(turn), last: f.last, images: f.images }];
    })
    .sort((a, b) => b.last.localeCompare(a.last) || b.images - a.images);
  const out: Seen[] = [];
  for (const s of all)
    if (
      !out.some(
        (o) =>
          o.code === s.code && Math.hypot(o.x - s.x, o.z - s.z) < SAME.distance && o.fx * s.fx + o.fz * s.fz > SAME.cos,
      )
    )
      out.push(s);
  return out;
}
