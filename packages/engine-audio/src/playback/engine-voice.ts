import type { CarDynamics } from "@arraona/shared";
import { setEngineSpeed } from "./engine-speed";

type EngineSynthesis = CarDynamics["engine"]["synthesis"];

interface Signals {
  voice: string;
  synthesis: EngineSynthesis;
  turbos: CarDynamics["engine"]["turbos"];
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
  private synthesis: EngineSynthesis | null = null;
  private simulated = false;
  private hasTurbos = false;

  private readonly tone: BiquadFilterNode;
  private resonance?: BiquadFilterNode;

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

  private fit(id: string, simulated: boolean, frame: Signals) {
    const node = new AudioWorkletNode(this.tone.context, simulated ? "engine-sim" : "engine", {
      numberOfInputs: 0,
      outputChannelCount: [1],
      processorOptions: simulated
        ? { module: this.module, synthesis: frame.synthesis, turbos: frame.turbos }
        : { firings: frame.synthesis.fallback.firingsPerRevolution },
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
    this.synthesis = frame.synthesis;
    this.simulated = simulated;
    this.hasTurbos = frame.turbos.length > 0;
    this.resonance?.disconnect();
    this.resonance = undefined;
    if (frame.synthesis.resonance && simulated) {
      this.resonance = this.tone.context.createBiquadFilter();
      this.resonance.type = "peaking";
      this.resonance.Q.value = frame.synthesis.resonance.q;
      node.connect(this.resonance).connect(this.tone);
    } else node.connect(this.tone);
  }

  get simulatesTurbos() {
    return this.simulated && this.current !== null && !this.failed.has(this.current) && this.hasTurbos;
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

  private select(id: string, frame: Signals) {
    const simulated = !!this.module && !this.failed.has(id);
    if (id !== this.current || frame.synthesis !== this.synthesis) this.fit(id, simulated, frame);
    return simulated ? frame.synthesis : frame.synthesis.fallback;
  }

  update(frame: Signals, now: number, id: string) {
    const profile = this.select(id, frame);
    const { tone, level } = profile;
    const { rpm, upshifting } = frame;
    const cut = upshifting && (frame.boost > 0 || this.simulated);
    const load = cut ? 0 : frame.load;
    const params = this.node!.parameters;
    setEngineSpeed(params.get("rpm"), rpm, now);
    params.get("load")?.setTargetAtTime(load, now, cut ? 0.01 : 0.04);
    params.get("throttle")?.setTargetAtTime(cut ? 0 : frame.throttle, now, 0.015);
    if (this.simulatesTurbos) this.turbo(params, frame, now);
    if (this.resonance) {
      // Three firings per revolution: bring out the second harmonic as the sequential pair spools.
      const resonance = frame.synthesis.resonance!;
      this.resonance.frequency.setTargetAtTime(Math.max(80, rpm * resonance.rpmHzPerRpm), now, 0.025);
      this.resonance.gain.setTargetAtTime(resonance.loadDb * load + resonance.boostDbPerBar * frame.boost, now, 0.04);
    }
    this.tone.frequency.setTargetAtTime(tone[0] + tone[1] * load + tone[2] * rpm, now, 0.06);
    const idling = Math.max(0, 1 - rpm / 2000);
    return level[0] + level[1] * idling + level[2] * load + level[3] * (rpm / 6500);
  }
}
