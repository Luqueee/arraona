import type { Step } from "../routing";

/** What is said: Spanish, with the names of streets apart so that a Catalan voice can say them. */
export interface Phrase {
  text: string;
  /** Said after `text`, or empty. */
  street: string;
  /** Said after the street, or empty. */
  tail: string;
}

const ORDINALS = ["primera", "segunda", "tercera", "cuarta", "quinta", "sexta", "séptima", "octava"];
const ordinal = (exit: number) => ORDINALS[exit - 1] ?? `número ${exit}`;
const side = (angle: number) => (angle > 0 ? "la izquierda" : "la derecha");

/** "gira a la derecha": what to do, as an order. */
export function orderOf({ kind, angle, exit }: Step): string {
  switch (kind) {
    case "turn":
      return `gira a ${side(angle)}`;
    case "slight":
      return `gira ligeramente a ${side(angle)}`;
    case "sharp":
      return `gira del todo a ${side(angle)}`;
    case "keep":
      return `mantente a ${side(angle)}`;
    case "straight":
      return "sigue recto";
    case "uturn":
      return "da la vuelta";
    case "roundabout":
      return `en la rotonda, toma la ${ordinal(exit)} salida`;
    case "arrive":
      return "llegarás a tu destino";
  }
}

export const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** For the panel: counts down in few, round steps. */
export function panelMetres(metres: number): string {
  if (metres >= 950) return `${(metres / 1000).toFixed(1).replace(".", ",")} km`;
  const step = metres >= 300 ? 100 : metres >= 100 ? 50 : 10;
  return `${Math.max(0, Math.round(metres / step) * step)} m`;
}

/** "200 metros", "1,2 kilómetros". */
export function spokenMetres(metres: number): string {
  if (metres >= 950) {
    const km = Math.round(metres / 100) / 10;
    return km === 1 ? "1 kilómetro" : `${String(km).replace(".", ",")} kilómetros`;
  }
  const step = metres >= 300 ? 100 : metres >= 100 ? 50 : 10;
  return `${Math.max(10, Math.round(metres / step) * step)} metros`;
}

/** With the distance, or without it when it is now. `then` follows at once and is told together. */
export function announce(step: Step, metres: number | null, then: Step | null): Phrase {
  const order = orderOf(step);
  if (step.kind === "arrive") {
    if (metres !== null) return { text: `En ${spokenMetres(metres)}, ${order}`, street: "", tail: "" };
    return { text: `Has llegado a tu destino${step.angle ? `, a ${side(step.angle)}` : ""}`, street: "", tail: "" };
  }
  const into = step.street && step.kind !== "uturn" ? " por" : "";
  return {
    text: (metres === null ? capital(order) : `En ${spokenMetres(metres)}, ${order}`) + into,
    street: into && step.street,
    tail: then ? `y luego ${orderOf(then)}` : "",
  };
}

/** After a turn with nothing to do for a while. */
export const goOn = (street: string, metres: number): Phrase =>
  street
    ? { text: "Sigue por", street, tail: `durante ${spokenMetres(metres)}` }
    : { text: `Sigue recto durante ${spokenMetres(metres)}`, street: "", tail: "" };

/** How long it takes to say, seconds. */
export function secondsToSay({ text, street, tail }: Phrase): number {
  const parts = Number(street !== "") + Number(tail !== "");
  return 0.3 + (text.length + street.length + tail.length) / 15.5 + 0.15 * parts;
}
