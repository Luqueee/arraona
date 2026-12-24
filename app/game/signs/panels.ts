/** What a board of a direction panel is for: blue on white in town, on orange for industry. */
export type BoardKind = "city" | "industry" | "grey";

/** Compass-like: up is straight on, "bend" turns off to the left. */
export type PanelArrow = "left" | "right" | "up" | "upLeft" | "downRight" | "bendLeft";

export interface Board {
  kind: BoardKind;
  arrow: PanelArrow | null;
  lines: { text: string; road?: string }[];
  /** Small pictures after the text. */
  marks?: ("parking" | "hospital")[];
}

/**
 * Direction panels that stand in the city, read by eye from street photographs (Mapillary, CC BY-SA 4.0, 2017-2020). Only
 * what can be read there is here: a line too blurred in all photographs is left out.
 */
export const PANELS: Record<string, Board[]> = {
  "panel:ripoll-sud": [
    { kind: "grey", arrow: "left", lines: [{ text: "Parc Ind. del Ripoll" }, { text: "Sector Sud" }] },
  ],
  "panel:ripoll-sud-ebre": [
    { kind: "industry", arrow: "left", lines: [{ text: "Parc Ind. del Ripoll" }, { text: "Sector Sud" }] },
  ],
  "panel:torre-romeu": [
    { kind: "city", arrow: "right", lines: [{ text: "Ronda de l'Ebre" }, { text: "(Totes direccions)" }] },
    { kind: "city", arrow: "right", lines: [{ text: "Torre-romeu" }, { text: "CAP La Serra" }], marks: ["hospital"] },
  ],
  "panel:uab": [
    { kind: "city", arrow: "right", lines: [{ text: "Campus Universitari UAB" }] },
    { kind: "city", arrow: "right", lines: [{ text: "La Cobertera" }] },
  ],
  "panel:gran-via-sud": [
    { kind: "city", arrow: "bendLeft", lines: [{ text: "Barcelona", road: "C-58" }, { text: "Terrassa" }] },
    {
      kind: "city",
      arrow: "bendLeft",
      lines: [
        { text: "Mollet del Vallès", road: "B-140" },
        { text: "Molins de Rei", road: "C-1413" },
      ],
    },
    { kind: "city", arrow: "bendLeft", lines: [{ text: "Gran Via - Sud" }, { text: "Bellaterra", road: "BV-1414" }] },
    { kind: "industry", arrow: "bendLeft", lines: [{ text: "Polígon Industrial" }] },
    { kind: "city", arrow: "bendLeft", lines: [{ text: "Escola Universitària" }, { text: "de Disseny Tèxtil" }] },
  ],
  "panel:gran-via-nord": [
    {
      kind: "city",
      arrow: "right",
      lines: [
        { text: "Caldes de Montbui", road: "C-1413" },
        { text: "Granollers", road: "C-155" },
      ],
    },
    {
      kind: "city",
      arrow: "right",
      lines: [
        { text: "Castellar del Vallès", road: "B-124" },
        { text: "Matadepera", road: "BV-1248" },
      ],
    },
    { kind: "city", arrow: "right", lines: [{ text: "Gran Via - Nord" }, { text: "Pl. d'Espanya" }] },
    {
      kind: "industry",
      arrow: "right",
      lines: [{ text: "Parc Industrial del Ripoll" }, { text: "(Sectors Centre i Nord)" }],
    },
    { kind: "city", arrow: "right", lines: [{ text: "Hospital de Sabadell" }], marks: ["hospital"] },
  ],
  "panel:tres-creus": [
    { kind: "city", arrow: "downRight", lines: [{ text: "Barcelona", road: "C-58" }, { text: "Terrassa" }] },
    { kind: "city", arrow: "downRight", lines: [{ text: "Gran Via - Sud" }, { text: "Bellaterra", road: "BV-1414" }] },
    { kind: "city", arrow: "downRight", lines: [{ text: "Escola Universitària" }, { text: "de Disseny Tèxtil URL" }] },
    { kind: "city", arrow: "upLeft", lines: [{ text: "Torre-romeu" }, { text: "Can Roqueta" }] },
    { kind: "city", arrow: "upLeft", lines: [{ text: "Campus Universitari UAB" }, { text: "Serveis Funeraris" }] },
  ],
  "panel:centre-salut": [{ kind: "grey", arrow: "up", lines: [{ text: "Centre" }], marks: ["parking"] }],
  "panel:centre-massague": [{ kind: "city", arrow: "right", lines: [{ text: "Centre" }], marks: ["parking"] }],
  "panel:zamenhof": [
    {
      kind: "city",
      arrow: "downRight",
      lines: [
        { text: "Caldes de Montbui", road: "C-1413" },
        { text: "Granollers", road: "C-155" },
      ],
    },
    {
      kind: "city",
      arrow: "downRight",
      lines: [{ text: "Gran Via" }, { text: "Hospital de Sabadell" }],
      marks: ["hospital"],
    },
  ],
  "panel:creu-alta": [
    {
      kind: "city",
      arrow: "downRight",
      lines: [{ text: "La Creu Alta" }, { text: "Castellar del Vallès", road: "B-124" }],
    },
    {
      kind: "city",
      arrow: "downRight",
      lines: [{ text: "Mercat de la Creu Alta" }, { text: "Pavelló de Can Balsach" }],
    },
    { kind: "city", arrow: "downRight", lines: [{ text: "Ca l'Estruch" }] },
  ],
};

export const BOARD = { width: 1.7, height: 0.34, gap: 0.05 } as const;
export const panelHeight = (boards: readonly Board[]): number => boards.length * (BOARD.height + BOARD.gap) - BOARD.gap;
