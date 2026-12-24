import type { RawPart } from "./catastro";
import { centroid, inRing, percentile } from "./geom";
import type { OsmFeature } from "./osm";
import type { Shape } from "./roof";

/** OSM name to the name shown in the game: civic and historic buildings only, never trading brands. */
const NOTABLE: Record<string, string> = {
  "Ajuntament de Sabadell": "Ajuntament",
  "Església de Sant Fèlix": "Església de Sant Fèlix",
  "Mercat Central": "Mercat Central",
  "Vapor Turull": "Vapor Turull",
  "Vapor Pissit": "Vapor Pissit",
  "Vapor Fills d'Esteve Serra": "Vapor Fills d'Esteve Serra",
  "Fàbrica Sampere": "Fàbrica Sampere",
  "Torre del Rellotge. Vapor Sempere": "Torre del Rellotge",
  "Fàbrica i despatx Successor de Camps Germans": "Fàbrica Camps Germans",
  "Taller de Serralleria dels Munné": "Serralleria Munné",
  "La Puríssima": "Església de la Puríssima",
  "Museu d'Història de Sabadell": "Museu d'Història",
  "Institut Català de Paleontologia Miquel Crusafont": "Institut de Paleontologia",
  "Fundació Antiga Caixa Sabadell 1859": "Antiga Caixa d'Estalvis",
  "L'Espai Cultura Fundació Sabadell 1859": "Espai Cultura",
  "Teatre Principal": "Teatre Principal",
  "Teatre La Faràndula": "Teatre La Faràndula",
  "Museu d'Art de Sabadell": "Museu d'Art",
  "Escolàpies de Sabadell": "Escolàpies",
  "Escola Pia de Sabadell": "Escola Pia",
};

export function findLandmarks(osm: OsmFeature[], parts: RawPart[]): (string | undefined)[] {
  const names: (string | undefined)[] = parts.map(() => undefined);
  const centres = parts.map((p) => centroid(p.ring));
  for (const { tags, path, closed } of osm) {
    const name = NOTABLE[tags.name ?? ""];
    if (!name) continue;
    if (closed) {
      centres.forEach(([x, z], i) => {
        if (inRing(path, x, z)) names[i] = name;
      });
      continue;
    }
    // Mapped as a point: the whole cadastral building around it.
    const ref = parts.find((p) => inRing(p.ring, path[0]!, path[1]!))?.ref;
    parts.forEach((p, i) => {
      if (p.ref === ref) names[i] ??= name;
    });
  }
  return names;
}

/** The bell tower is one of the church's own cadastral parts: the one that rises clearly above the nave. */
export function tagTower(names: (string | undefined)[], shapes: Shape[]): void {
  const church = names.flatMap((name, i) => (name === "Església de Sant Fèlix" ? [i] : []));
  const tops = church.map((i) => shapes[i]!.y1).sort((a, b) => a - b);
  const tower = church.find((i) => shapes[i]!.y1 === tops.at(-1));
  if (tower !== undefined && tops.at(-1)! > percentile(tops, 0.5) + 6) names[tower] = "Campanar de Sant Fèlix";
}
