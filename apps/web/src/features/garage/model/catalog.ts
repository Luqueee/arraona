import { useMemo } from "react";
import type { CarId, CarMod } from "@arraona/shared";
import { useMods } from "~/entities/actors";
import { CAR_COPY, CAR_IDS } from "~/entities/vehicle";

export interface Entry {
  carId: CarId;
  mod: CarMod | null;
}

const BUILT_IN: readonly Entry[] = CAR_IDS.map((carId) => ({ carId, mod: null }));

// Curated by exterior and cockpit detail, without loading models in the garage.
const priority = [
  "porsche-993-turbo",
  "ferrari-512-tr",
  "lamborghini-diablo-vt",
  "toyota-sera",
  "toyota-corolla-bz",
  "toyota-supra-rz",
  "nissan-skyline-r34",
  "honda-nsx",
  "bmw-m8-competition",
  "vallesa",
  "ferrari-daytona-sp3",
  "mercedes-amg-gt3",
  "mazda-787b",
  "ferrari-599xx",
  "bmw-m4-modified",
  "garbi",
  "lamborghini-gallardo-lp560",
];

function textureRank(id: string) {
  const rank = priority.indexOf(id);
  return rank < 0 ? priority.length : rank;
}

const searchable = (text: string) =>
  text
    .normalize("NFD")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");

export function useCatalog(query: string) {
  const mods = useMods((state) => state.mods);
  const cars = useMemo(() => {
    const entries = [...BUILT_IN, ...mods.map((mod): Entry => ({ carId: mod.base, mod }))];
    return entries
      .map((entry) => ({
        entry,
        key: searchable(entry.mod?.name ?? CAR_COPY[entry.carId].name),
        rank: textureRank(entry.mod?.id ?? entry.carId),
      }))
      .sort((a, b) => a.rank - b.rank);
  }, [mods]);
  const terms = query.split(/\s+/).map(searchable).filter(Boolean);
  const matches = terms.length ? cars.filter(({ key }) => terms.every((term) => key.includes(term))) : cars;
  return { matches, total: cars.length };
}
