import type { CarDynamics } from "@arraona/shared";

import type { AudioFrame } from "./game-audio";

export function audioFrame(engine: CarDynamics["engine"]): AudioFrame {
  return {
    playing: false,
    volume: 0,
    driving: false,
    voice: engine.id,
    synthesis: engine.synthesis,
    turbos: engine.turbos,
    release: engine.release,
    engineOn: false,
    rpm: 0,
    load: 0,
    throttle: 0,
    boost: 0,
    compressors: [],
    upshifting: false,
    speed: 0,
    squeal: 0,
    scrabble: 0,
    rumble: 0,
    rumbleRate: 0,
    wash: 0,
    airspeed: 0,
    rotors: 0,
    timeOfDay: 0,
  };
}
