import type { BuildingPart } from "../../../contracts";

export type Site =
  | "millenium"
  | "cambra"
  | "departmentStore"
  | "verdi"
  | "orenetes"
  | "llac"
  | "glassTower"
  | "bank"
  | "sabadell"
  | "tauli"
  | "urgencies";

/** Each cadastral parcel has several adjoining volumes, including the stepped crown. */
export function eixSite({ ref, id }: BuildingPart): Site | undefined {
  switch (ref) {
    // Limit the hospital treatment to the two wings on Antoni Forrellad.
    case "6012019DG2061B":
      switch (id.slice(ref.length + 1)) {
        case "20":
        case "21":
          return "tauli";
        case "38":
        case "41":
          return "urgencies";
        default:
          return;
      }
    case "5104701DG2050B":
      return "bank";
    case "4803016DG2040A":
    case "4803017DG2040A":
    case "4803018DG2040A":
    case "4803019DG2040A":
      return "sabadell";
    case "4808201DG2040A":
    case "4808202DG2040A":
    case "4808203DG2040A":
      return "glassTower";
    case "4807501DG2040A":
      return "orenetes";
    case "4807502DG2040A":
      return "llac";
    case "4909002DG2040A":
      return "millenium";
    case "4810001DG2041A":
      return "cambra";
    case "4811102DG2041A":
      return "verdi";
    case "4909001DG2040A":
      return "departmentStore";
  }
}

export type Monument = "market" | "townhall" | "church" | "tower" | "fira" | "stadium" | "principal" | "oliver";

/** Cadastral parcels in the centre; the bell tower is a separate octagonal part of the church parcel. */
export function monument(part: BuildingPart): Monument | undefined {
  if (part.id === "5998023DF2959H.6") return "oliver";
  if (part.id === "5798025DF2959H.13") return "principal";
  if (part.ref === "6599005DF2969H") return "fira";
  if (part.id === "4410001DG2041A.2" || part.id === "4410001DG2041A.4") return "stadium";
  if (part.ref === "5501001DG2050B") return "market";
  if (part.ref === "5800701DG2050B") return "townhall";
  if (part.ref === "5701501DG2050B" && part.landmark?.includes("Campanar")) return "tower";
  if (part.ref === "5701501DG2050B" && part.landmark?.includes("Església")) return "church";
}
