import { announce, goOn, type Phrase, secondsToSay } from "./phrases";
import type { Plan } from "../routing";
import type { Step } from "../routing";

/** Nobody crawls for ever: slower than this, a turn is announced by its distance, m/s. */
const SLOWEST = 5;
/** Between the end of an announcement and the turn, seconds. */
const TO_REACT = 3;
/** Speed at which turns are taken, m/s, and how a driver brakes for one, m/s². */
const TURNING = 6;
const BRAKING = 6;
/** The order itself is never given farther away than this, metres. */
const NOW_WITHIN = 90;
/** Turning round starts wherever there is room, from this close on, metres. */
const HERE = 15;
/** At least this long between saying a turn with its distance and saying it again without, seconds. */
const APART = 3.5;
/** A first word about a turn long before it, seconds ahead, and only when it is at least this far, metres. */
const EARLY = 30;
const EARLY_FROM = 500;
/** Told at the start of the route, a turn this close needs no second word but the order, metres. */
const SOON = 150;
/** Out of a turn the speed says little about how far away the next one is, seconds. */
const SETTLED = 4;
/** From here on the driver hears how long the road goes on, metres. */
const LONG = 700;
/** The next one is told with this one when it follows within so many seconds, or metres. */
const TOGETHER = 5;
const TOGETHER_METRES = 70;

/** From worst to best informed. */
const Told = { Nothing: 0, Road: 1, Early: 2, Near: 3, Now: 4 } as const;

/** Turning round is asked for once: its place moves along with a car that does not. */
const keyOf = ({ kind, x, z }: Step) => (kind === "uturn" ? kind : `${kind} ${Math.round(x)} ${Math.round(z)}`);

/** Decides what the voice says and when. It goes by the time that is left, so that it is right at any speed. */
export class Announcer {
  /** The step it is about, by its place on the map: another way there may lead to the same turn. */
  private step = "";
  private told: number = Told.Nothing;
  /** When the last announcement of this step ends, seconds. */
  private until = 0;
  /** When this step became the next one. */
  private since = 0;
  /** The step that has been announced together with the one before it. */
  private ahead = "";
  private greeted = false;

  /** To be asked only while nothing is being said. `now` in seconds, `distance` to the step in metres, `speed` in m/s. */
  next(plan: Plan, step: number, distance: number, speed: number, now: number): Phrase | null {
    const current = plan.steps[step]!;
    const key = keyOf(current);
    if (key !== this.step) {
      this.step = key;
      this.told = key === this.ahead ? Told.Near : Told.Nothing;
      this.since = now;
    }
    const pace = Math.max(SLOWEST, speed);
    const left = distance / pace;
    const braking = Math.max(0, speed - TURNING) / BRAKING;
    const then = this.following(plan, step, pace);

    if (current.kind === "uturn" && distance < HERE) {
      if (this.told === Told.Now) return null;
      return this.say(Told.Now, { text: "Cuando puedas, da la vuelta", street: "", tail: "" }, now, null);
    }
    if (this.told < Told.Now && current.kind !== "arrive") {
      const order = announce(current, null, null);
      const short = { ...order, text: order.text.replace(/ por$/, ""), street: "" };
      const due = distance <= NOW_WITHIN && left <= secondsToSay(short) + 1 + braking;
      if (due) {
        const rested = this.told < Told.Near || now - this.until > APART;
        // Too late to be of use, or said a moment ago.
        if (!rested || left < secondsToSay(short) * 0.7) {
          this.told = Told.Now;
          return null;
        }
        // Nothing has been said about it yet: with the street if there is time.
        const full = announce(current, null, then);
        const wanted = this.told < Told.Near ? full : { ...short, tail: full.tail };
        const phrase = left > secondsToSay(wanted) + 0.5 ? wanted : short;
        return this.say(Told.Now, phrase, now, phrase.tail ? then : null);
      }
    }

    if (this.told < Told.Near) {
      const phrase = announce(current, Math.max(10, distance - pace * 0.6), then);
      if (left <= secondsToSay(phrase) + TO_REACT + braking) return this.say(Told.Near, phrase, now, then);
    }

    if (this.told === Told.Nothing) {
      // The start has its own word, or the driver would wait in silence.
      const first = !this.greeted;
      this.greeted = true;
      if (first || (distance > LONG && now - this.since > 1.2)) {
        const phrase = first ? announce(current, distance, null) : goOn(plan.steps[step - 1]?.street ?? "", distance);
        return this.say(distance < SOON ? Told.Near : left > EARLY + 15 ? Told.Road : Told.Early, phrase, now, null);
      }
    }
    const settled = this.told === Told.Road || (distance <= LONG && now - this.since > SETTLED);
    if (this.told < Told.Early && distance > EARLY_FROM && left <= EARLY && settled)
      return this.say(Told.Early, announce(current, distance - pace * 0.6, null), now, null);
    return null;
  }

  private say(told: number, phrase: Phrase, now: number, then: Step | null): Phrase {
    this.told = told;
    this.until = now + secondsToSay(phrase);
    if (then) this.ahead = keyOf(then);
    return phrase;
  }

  /** What comes so soon after a step that there would be no time to announce it by itself. */
  private following({ steps }: Plan, step: number, pace: number): Step | null {
    const next = steps[step + 1];
    if (!next) return null;
    const gap = next.at - steps[step]!.end;
    return gap < Math.max(TOGETHER_METRES, Math.min(pace, 14) * TOGETHER) ? next : null;
  }
}
