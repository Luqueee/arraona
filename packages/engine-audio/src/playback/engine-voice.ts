import { setEngineSpeed } from "./engine-speed";

interface Profile {
  turbos?: boolean;
  /** Cut-off of the low-pass, Hz: closed throttle at rest, what the load adds, and what each rpm does. */
  tone: readonly [base: number, load: number, rpm: number];
  /** Level: always, at idle, with load and with revs. */
  level: readonly [base: number, idle: number, load: number, revs: number];
}

const four: Profile = { tone: [1100, 2400, 0.46], level: [0.29, 0.36, 0.36, 0.09] };
const boosted: Profile = { turbos: true, tone: [1450, 2700, 0.48], level: [0.33, 0.46, 0.45, 0.09] };
const race: Profile = { tone: [1250, 2900, 0.5], level: [0.31, 0.42, 0.41, 0.09] };
const profiles = new Map<string, Profile>([
  ["vallesa", four],
  ["garbi", boosted],
  ["toyota-corolla-bz", four],
  ["toyota-sera", four],
  ["bmw-m4-modified", boosted],
  ["bmw-m8-competition", boosted],
  ["honda-nsx", boosted],
  ["nissan-skyline-r34", boosted],
  ["toyota-supra-rz", { turbos: true, tone: [830, 2150, 0.39], level: [0.34, 0.49, 0.4, 0.1] }],
  ["mazda-787b", race],
  ["mercedes-amg-gt3", race],
  ["ferrari-599xx", race],
  ["ferrari-daytona-sp3", race],
  ["lamborghini-gallardo-lp560", race],
]);
const fallback = {
  vallesa: { tone: [700, 1500, 0.22], level: [0.24, 0.85, 0.16, 0.08] },
  garbi: { tone: [650, 1900, 0.55], level: [0.3, 0.5, 0.2, 0.06] },
} as const;

interface Signals {
  voice: keyof typeof fallback;
  rpm: number;
  load: number;
  throttle: number;
  boost: number;
  compressors: readonly number[];
  upshifting: boolean;
}

export class EngineVoice {
  private node: AudioWorkletNode | null = null;
  private current: string | null = null;
  private failed = new Set<string>();

  private readonly tone: BiquadFilterNode;

  private constructor(
    destination: GainNode,
    private readonly module?: WebAssembly.Module,
  ) {
    this.tone = destination.context.createBiquadFilter();
    this.tone.type = "lowpass";
    this.tone.frequency.value = 1400;
    this.tone.connect(destination);
  }

  private static async compile() {
    try {
      const response = await fetch(new URL("./engine-sim.wasm", import.meta.url));
      if (!response.ok) throw new Error(`Engine Simulator WASM: HTTP ${response.status}`);
      return await WebAssembly.compile(await response.arrayBuffer());
    } catch (error) {
      console.error("Engine Simulator unavailable", error);
      return undefined;
    }
  }

  static async prepare(context: BaseAudioContext) {
    const [module] = await Promise.all([
      EngineVoice.compile(),
      context.audioWorklet.addModule(new URL("./engine-worklet.js", import.meta.url)),
    ]);
    return (gain: GainNode) => new EngineVoice(gain, module);
  }

  private fit(id: string, simulated: boolean) {
    const node = new AudioWorkletNode(this.tone.context, simulated ? "engine-sim" : "engine", {
      numberOfInputs: 0,
      outputChannelCount: [1],
      processorOptions: simulated ? { module: this.module, profile: id } : { id },
    });
    if (simulated) {
      node.onprocessorerror = (error) => {
        this.failed.add(id);
        if (this.node === node) this.current = null;
        console.error(`Engine Simulator failed for ${id}`, error);
      };
    }
    this.node?.port.postMessage("stop");
    this.node?.disconnect();
    this.node = node;
    this.current = id;
    node.connect(this.tone);
  }

  get simulatesTurbos() {
    const id = this.current;
    return !!this.module && id !== null && !this.failed.has(id) && profiles.get(id)?.turbos === true;
  }

  pop(strength: number, now: number) {
    const pop = this.node?.parameters.get("pop");
    pop?.setValueAtTime(strength, now);
    pop?.setValueAtTime(0, now + 0.01);
  }

  private turbo(params: AudioParamMap, frame: Signals, now: number) {
    params.get("boost")?.setTargetAtTime(frame.boost, now, 0.015);
    params.get("primary")?.setTargetAtTime(frame.compressors[0] ?? 0, now, 0.015);
    params.get("secondary")?.setTargetAtTime(frame.compressors[1] ?? 0, now, 0.015);
  }

  private select(id: string, base: Signals["voice"]) {
    const profile = this.module && !this.failed.has(id) ? profiles.get(id) : undefined;
    if (id !== this.current) this.fit(id, !!profile);
    return profile ?? fallback[base];
  }

  update(frame: Signals, now: number, id: string) {
    const profile = this.select(id, frame.voice);
    const { tone, level } = profile;
    const { rpm, upshifting } = frame;
    const cut = upshifting && (frame.boost > 0 || profile !== fallback[frame.voice]);
    const load = cut ? 0 : frame.load;
    const params = this.node!.parameters;
    setEngineSpeed(params.get("rpm"), rpm, now);
    params.get("load")?.setTargetAtTime(load, now, cut ? 0.01 : 0.04);
    params.get("throttle")?.setTargetAtTime(cut ? 0 : frame.throttle, now, 0.015);
    if (this.simulatesTurbos) this.turbo(params, frame, now);
    this.tone.frequency.setTargetAtTime(tone[0] + tone[1] * load + tone[2] * rpm, now, 0.06);
    const idling = Math.max(0, 1 - rpm / 2000);
    return level[0] + level[1] * idling + level[2] * load + level[3] * (rpm / 6500);
  }
}
