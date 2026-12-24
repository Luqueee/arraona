import type { CellId, DrivingEvent } from "../../../app/game/contracts";

export interface Spec {
  id: string;
  kind: DrivingEvent["kind"];
  name: string;
  /** Streets the name refers to; the route has to use them. */
  passes: string[];
  laps: number;
  /** The cells it runs through; the centre if not given. */
  cells?: CellId[];
  /** Longest stretch without a gate, metres; 180 if not given. Open roads have fewer places for one. */
  spread?: number;
  /** x, z on the map, on the streets to follow. The first is the start; on deliveries the others are the stops. */
  via: [x: number, z: number][];
}

export const SPECS: Spec[] = [
  {
    id: "vuelta-al-forn",
    kind: "circuit",
    name: "Vuelta al Forn",
    passes: ["Carrer del Forn"],
    laps: 3,
    via: [[-175, -311], [-251, -341], [-348, -358], [-245, -483], [-129, -407]],
  },
  {
    id: "raval-de-fora",
    kind: "circuit",
    name: "Vuelta al Raval de Fora",
    passes: ["Raval de Fora"],
    laps: 2,
    via: [[98, -142], [123, -329], [262, -393], [311, -320], [221, -222], [179, -230], [143, -222], [137, -111]],
  },
  {
    id: "ronda-de-zamenhof",
    kind: "circuit",
    name: "Gran Ronda de Zamenhof",
    passes: ["Ronda de Zamenhof"],
    laps: 2,
    via: [[-110, -399], [-287, -422], [-338, -473], [-360, -372], [-389, -325], [-308, -190], [-210, 53], [-122, 44], [-25, -89], [-3, -212], [21, -286]],
  },
  {
    id: "subida-estrella",
    kind: "sprint",
    name: "La subida de l'Estrella",
    passes: ["Carrer de l'Estrella"],
    laps: 1,
    via: [[-370, 258], [-283, 161], [-408, -152], [-338, -349], [-323, -398], [-330, -466], [-448, -396]],
  },
  {
    id: "calderon-vilarrubias",
    kind: "sprint",
    name: "De Calderón a Vilarrúbias",
    passes: ["Carrer de Vilarrúbias"],
    laps: 1,
    via: [[41, -24], [-291, 102], [-275, 5], [-163, -113], [-82, -247], [-52, -344], [-170, -371], [-50, -421], [103, -480]],
  },
  {
    id: "rambla-abajo",
    kind: "sprint",
    name: "Rambla abajo",
    passes: ["Rambla"],
    laps: 1,
    via: [[166, -143], [165, 5], [183, 149], [250, 347], [334, 453], [336, 297], [391, 238], [446, 224]],
  },
  {
    id: "recados-escola-pia",
    kind: "delivery",
    name: "Recados en l'Escola Pia",
    passes: ["Carrer de l'Escola Pia"],
    laps: 1,
    via: [[218, -219], [21, -150], [-139, -137], [-244, -30], [-167, 153], [-130, 305]],
  },
  {
    id: "paquetes-placa-valles",
    kind: "delivery",
    name: "Paquetes para la Plaça del Vallès",
    passes: ["Plaça del Vallès"],
    laps: 1,
    via: [[-400, 476], [-460, 300], [-362, 254], [-154, 264], [-138, 432], [-19, 317]],
  },
  {
    id: "reparto-salut",
    kind: "delivery",
    name: "Reparto en la calle de la Salut",
    passes: ["Carrer de la Salut"],
    laps: 1,
    via: [[440, -445], [290, -283], [140, -314], [35, -455], [20, -334], [137, -45]],
  },
  {
    id: "encargos-garcilaso",
    kind: "delivery",
    name: "Encargos en la calle Garcilaso",
    passes: ["Carrer de Garcilaso"],
    laps: 1,
    via: [[-480, -102], [-240, -190], [-60, -258], [20, -334], [-150, -319], [-345, -328]],
  },
  {
    id: "circuito-can-roqueta",
    kind: "circuit",
    name: "Circuito de Can Roqueta",
    passes: ["Avinguda de Can Roqueta", "Carrer dels Corrals Nous", "Avinguda de Can Bordoll"],
    laps: 2,
    cells: ["2_1", "3_1"],
    via: [[2300, 1213], [2450, 1205], [2400, 938], [2224, 682], [2085, 694], [2046, 810], [2060, 1056], [2118, 1223]],
  },
  {
    id: "centro-can-roqueta",
    kind: "sprint",
    name: "Del centro a Can Roqueta",
    passes: ["Rambla", "Carrer de les Tres Creus", "Camí de Torre-romeu", "Ronda de l'Ebre", "Avinguda de Can Bordoll"],
    laps: 1,
    cells: ["0_0", "1_0", "1_1", "2_0", "2_1"],
    spread: 200,
    via: [[272, 406], [278, 287], [640, 228], [920, 232], [1186, 371], [1389, 250], [1430, 74], [1666, 113], [1821, 251], [1990, 441], [2280, 566], [2410, 790]],
  },
];
