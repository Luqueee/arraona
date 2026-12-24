// What has been read by eye, in map coordinates: panels in the photographs of Mapillary (CC BY-SA 4.0) and paint in the
// orthophoto of the ICGC (CC BY 4.0). Cells without entries here are drawn from the data and the rules alone.
import type { PaintColour } from "../../../app/game/contracts";
import type { SymbolKind } from "../../../app/game/signs/symbols";

/** Direction panels: place, compass bearing their front looks to, and code in app/game/signs/panels.ts. */
export const PANEL_POSTS: { x: number; z: number; bearing: number; panel: string }[] = [
  { x: 1360, z: 96.1, bearing: 61, panel: "panel:ripoll-sud" },
  { x: 1430, z: 66.5, bearing: 111, panel: "panel:ripoll-sud-ebre" },
  { x: 1381.9, z: 114.1, bearing: 183, panel: "panel:torre-romeu" },
  { x: 966.3, z: 225.5, bearing: 97, panel: "panel:uab" },
  { x: 816.8, z: 208.8, bearing: 112, panel: "panel:gran-via-sud" },
  { x: 860.5, z: 215.6, bearing: 106, panel: "panel:gran-via-nord" },
  { x: 764.9, z: 226.8, bearing: 318, panel: "panel:tres-creus" },
  { x: 216.4, z: -224.4, bearing: 60, panel: "panel:centre-salut" },
  { x: -18, z: -427.7, bearing: 205, panel: "panel:centre-massague" },
  { x: -33.8, z: -445.9, bearing: 198, panel: "panel:zamenhof" },
  { x: -28, z: -423.5, bearing: 150, panel: "panel:creu-alta" },
];

/** Things Mapillary took for a plate of the street, or plates of road works: within 2.5 m, this kind of value. */
export const NOT_A_PLATE: { x: number; z: number; value: RegExp; why: string }[] = [
  { x: 1363.5, z: 73.6, value: /no-entry/, why: "road works, street closed for a day" },
  { x: 754, z: 202.4, value: /roadworks|limit-20|narrows|priority-over/, why: "road works" },
  { x: 1390.3, z: 201.9, value: /roadworks/, why: "road works" },
  { x: 937.4, z: 85.7, value: /yield/, why: "advertisement" },
  { x: 968.5, z: 128.5, value: /no-parking/, why: "driveway plate, comes from the city" },
  { x: 824.7, z: 34.6, value: /no-parking/, why: "driveway plate, comes from the city" },
  { x: 842, z: 111.3, value: /no-parking/, why: "driveway plate, comes from the city" },
  { x: 960.4, z: 179.2, value: /no-horn/, why: "driveway plate, comes from the city" },
];

/** Crossings for bicycles: two red bands with white squares, from the middle of one end to the other. */
export const CYCLE_CROSSINGS: { from: [number, number]; to: [number, number]; width: number }[] = [
  { from: [-37.1, -435.6], to: [-25.9, -415.5], width: 4.2 },
  { from: [110.5, -113.7], to: [116.3, -100.3], width: 3.4 },
];

/** Hatched islands: outline and direction of the bars (degrees clockwise from north). */
export const ISLANDS: { outline: [number, number][]; bars: number }[] = [
  {
    outline: [
      [1100.5, 276.3],
      [1101.3, 282.3],
      [1100.1, 287.1],
      [1097.9, 285.6],
      [1096.8, 280.8],
    ],
    bars: 60,
  },
  {
    outline: [
      [-194.8, 69.2],
      [-192.2, 66.3],
      [-186.9, 65.1],
      [-183.4, 67.1],
      [-187.5, 68.6],
      [-192.2, 69.8],
    ],
    bars: 20,
  },
];

/** Signs on the asphalt that no data has. */
export const PAINTED: { x: number; z: number; bearing: number; kind: SymbolKind; colour?: PaintColour }[] = [
  { x: 746.4, z: 225.6, bearing: 100, kind: "30" },
  { x: 769.4, z: 232, bearing: 80, kind: "through" },
  { x: 755.6, z: 218.4, bearing: 195, kind: "through" },
  { x: 763, z: 213.6, bearing: 255, kind: "through" },
  { x: 754.9, z: 199, bearing: 75, kind: "through" },
];
