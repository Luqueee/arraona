import { create } from "zustand";
import type { CarId } from "../game/contracts";
import { runtime, useGame } from "../game/state";

export const CAR_IDS: readonly CarId[] = ["vallesa", "garbi"];

export const CAR_COPY: Record<CarId, { name: string; line: string; paint: string }> = {
  vallesa: {
    name: "Toyota Corolla AE86",
    line: "Compacto y noble: perdona los errores.",
    paint: "#8c1d18",
  },
  garbi: {
    name: "Mazda RX-7",
    line: "Deportivo japonés: los turbos piden manos.",
    paint: "#ea6c00",
  },
};

export const PAINTS: readonly { name: string; color: string }[] = [
  { name: "Rojo granza", color: "#8c1d18" },
  { name: "Naranja butano", color: "#ea6c00" },
  { name: "Amarillo gualda", color: "#d79a16" },
  { name: "Verde botella", color: "#17402f" },
  { name: "Azul índigo", color: "#14264a" },
  { name: "Blanco tiza", color: "#e8e7e2" },
  { name: "Plata", color: "#a3a8ad" },
  { name: "Negro tinta", color: "#0d0e10" },
];

/** Paint chosen for each car, by `carId` or by `modId` for the player's own. */
export type Paints = Record<string, string>;

export const usePaints = create<Paints>()(() => ({}));

/** What a car was last painted, or the colour it (or the car a mod is based on) comes in. */
export const paintOf = (paints: Paints, carId: CarId, modId: string | null) =>
  paints[modId ?? carId] ?? CAR_COPY[carId].paint;

const paintCar = () => {
  const { carId, modId } = useGame.getState();
  runtime.car.paint = paintOf(usePaints.getState(), carId, modId);
};
usePaints.subscribe(paintCar);
useGame.subscribe((state, previous) => {
  if (state.carId !== previous.carId || state.modId !== previous.modId) paintCar();
});
paintCar();
