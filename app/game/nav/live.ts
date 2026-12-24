/** What the guide knows this frame. Written by the guide and the voice, read by the maps, the panel and the sound. */
export const live = {
  /** The voice, or the short sound that stands in for it, is being heard. */
  speaking: false,
  /** Metres of the route that lie behind, and the last point of its line that does. */
  along: 0,
  point: 0,
  /** Index in `Plan.steps` of what comes next, and the metres to it. */
  step: 0,
  distance: 0,
  /** Of the whole route. */
  metresLeft: 0,
  secondsLeft: 0,
  /** The route begins on a street that the car has yet to reach. */
  approaching: false,
  /** Out of the car: the route waits. */
  waiting: false,
};
