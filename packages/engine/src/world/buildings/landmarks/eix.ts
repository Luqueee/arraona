import type { Sink, Wall } from "../walls";
import type { Site } from "./sites";
import { hospital } from "./eix/hospital";
import { chamberOfCommerce } from "./eix/cambra";
import { plazaFacade } from "./eix/plaza";
import { departmentStore } from "./eix/retail";
import { granHotelVerdi } from "./eix/verdi";
import { glassTower, millenium, lakeResidence } from "./eix/towers";

export function eixWall(site: Site, sink: Sink, wall: Wall, top: number) {
  if (top <= wall.lo) return;
  switch (site) {
    case "tauli":
    case "urgencies":
      return hospital(sink, wall, top, site === "urgencies");
    case "cambra":
      return chamberOfCommerce(sink, wall, top);
    case "sabadell":
    case "bank":
      return plazaFacade(sink, wall, top, site === "bank");
    case "glassTower":
      return glassTower(sink, wall, top);
    case "orenetes":
    case "llac":
      return lakeResidence(sink, wall, top, site === "llac");
    case "millenium":
      return millenium(sink, wall, top);
    case "verdi":
      return granHotelVerdi(sink, wall, top);
    case "departmentStore":
      return departmentStore(sink, wall, top);
  }
}
