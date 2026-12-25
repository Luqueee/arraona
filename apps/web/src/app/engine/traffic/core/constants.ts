import { CAR } from "@arraona/shared";

export const POOL = 28;
export const NEAREST = 60;
export const FARTHEST = 220;
/** Down a long open road a car comes into sight here, a few pixels high, and goes a little farther out. */
export const HORIZON = 320;
/** The drone sees everything this close to the middle of its picture, as a cosine: 55 degrees to each side. */
export const AIR_VIEW = 0.57;
/** From this high up buildings hide nothing, metres. */
export const ABOVE_ROOFS = 15;
export const HALF_LENGTH = CAR.length / 2;
export const AXLE = CAR.wheelbase / 2;
/** Edges planned beyond the current one. */
export const AHEAD = 4;

/** For the player, for the body of every car and its way round another, and for forty parked cars out of their bays. */
export const OBSTACLES = 4 + POOL * 23 + 40 * 3;
/** Owners of obstacles that are not a car of the pool. */
export const Player = -1;
export const Parked = -2;

export const Off = 0;
export const Driving = 1;
export const Held = 2;
export const Loose = 3;

export const HARDEST = 8.5;
/** What a driver counts on to get across, in m/s², and the share of that time that has to be free. */
export const PULL_AWAY = 1.4;
export const GAP = 0.75;
export const LEFT_TURN = 0.55;
/** Seconds at a junction after which a driver stops giving way. */
export const PATIENCE = 4;
/** Seconds after which the others stop and let that driver go. */
export const OVERDUE = 5;
/** Seconds without moving after which a car may be recycled out of sight. */
export const STUCK = 14;
/** Knocks in m/s: less than the first is a brush or a false alarm, and from the second on the car is broken. */
export const FELT = 1;
export const WRECKING = 5.5;
/** Seconds that a driver stands with the hazard lights on after a lighter one. */
export const SHAKEN = [6, 12] as const;
/** Seconds that a car stands there before it may vanish out of sight: one that could not drive on, and a broken one. */
export const ABANDONED = 20;
export const WRECK_STAYS = 60;
/** With more broken cars than this the oldest may go sooner, so that enough of the pool keeps driving. */
export const WRECKS = 6;
/** Metres kept free behind a broken-down car, to steer round it. */
export const STEERING_ROOM = 6.5;
/** Ways round it: metres to swing out over and metres aside, to the right positive. The first that fits is taken. */
export const SWING_OVER = [12, 9, 6.5, 5];
export const SWING_ASIDE = [-1.2, 1.2, -1.8, 1.8, -2.4, 2.4, -3, 3, -3.6];
/** Speed on the way round, in m/s. */
export const SWING_SPEED = 4.5;
export const BODY = 0.95;
/** Metres between the heights of two things that do not meet: one is on a bridge. */
export const LEVEL = 3;
export const REACH = 1.12;
/** Metres beside its lane and radians across it from which a car still gets back by itself. */
export const ASTRAY = 2.5;
export const ASKEW = 0.5;

/** Seconds and least metres that moving over to the next lane takes. */
export const SHIFT_TIME = 3.6;
export const SHIFT_LENGTH = 15;
/** Seconds a driver stays in a lane before moving over again. */
export const SETTLE = 5;
/** Below this speed, in m/s, lanes are queues, and one may move past the other on either side. */
export const QUEUE = 4;
/** Turning inside a roundabout, in radians: when the inner lane moves out, and when everyone has to leave. */
export const RING_OUT = 2.4;
export const RING_LAST = 4.2;

export const wrap = (a: number) => a - 2 * Math.PI * Math.round(a / (2 * Math.PI));
