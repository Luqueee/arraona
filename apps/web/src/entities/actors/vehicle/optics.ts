/** Stored in the spare byte of aPart. Brake lights can illuminate independently. */
export function opticalGain(name: string) {
  switch (name) {
    case "lamp_fog":
      return 2;
    case "lamp_high":
    case "lamp_head":
      return 5;
    case "lamp_beam":
      return 1;
    case "lamp_tail":
      return 6;
    case "lamp_brake":
      return 3;
    default:
      return 0;
  }
}
