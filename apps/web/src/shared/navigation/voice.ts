import { useGame } from "@arraona/shared";
import { live } from "./live";
import { type Phrase, secondsToSay } from "@arraona/navigation";
import { useNav } from "./store";

/** Loudness of the short sound that is heard where no voice is installed. */
const CHIME = 0.16;
const CHIME_TIME = 420;
/** A little faster than reading aloud. */
const RATE = 1.06;

/** The best voice for a language: one that is installed, then any other. */
function pick(voices: readonly SpeechSynthesisVoice[], language: string, region: string): SpeechSynthesisVoice | null {
  const speaks = voices.filter(({ lang }) => lang.toLowerCase().startsWith(language));
  const merit = ({ lang, localService, name }: SpeechSynthesisVoice) =>
    (localService ? 4 : 0) +
    (lang.replace("_", "-").toLowerCase() === region ? 2 : 0) +
    // The better recordings of a system say so in their name.
    (/enhanced|premium|mejorada|millorada/i.test(name) ? 1 : 0);
  return speaks.reduce<SpeechSynthesisVoice | null>(
    (best, voice) => (best && merit(best) >= merit(voice) ? best : voice),
    null,
  );
}

/** Says one thing at a time. */
class Voice {
  private spanish: SpeechSynthesisVoice | null = null;
  private catalan: SpeechSynthesisVoice | null = null;
  /** Kept while they sound: a browser may drop, half said, what nobody holds. */
  private saying: SpeechSynthesisUtterance[] = [];
  private guard: number | undefined;
  private context: AudioContext | null = null;

  constructor() {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
    const choose = () => {
      const voices = speechSynthesis.getVoices();
      this.spanish = pick(voices, "es", "es-es");
      this.catalan = pick(voices, "ca", "ca-es");
    };
    choose();
    speechSynthesis.addEventListener("voiceschanged", choose);
  }

  /** Whether a Spanish voice is installed. */
  get speaks(): boolean {
    return this.spanish !== null;
  }

  say(phrase: Phrase) {
    const { voice, volume } = useNav.getState();
    const loudness = volume * useGame.getState().volume;
    if (!voice || loudness === 0) return;
    this.stop();
    if (!this.spanish) return this.chime(loudness);
    const { text, street, tail } = phrase;
    // Names have accents and sounds that a Spanish voice gets wrong. In one piece it at least does not stop for them.
    const parts: [string, SpeechSynthesisVoice][] =
      street && this.catalan
        ? [
            [text, this.spanish],
            [street, this.catalan],
            [tail, this.spanish],
          ]
        : [[[text, street, tail].filter(Boolean).join(" "), this.spanish]];
    live.speaking = true;
    this.saying = parts
      .filter(([words]) => words !== "")
      .map(([words, by]) => {
        const utterance = new SpeechSynthesisUtterance(words);
        utterance.voice = by;
        utterance.lang = by.lang;
        utterance.rate = RATE;
        utterance.volume = Math.min(1, loudness * 1.4);
        return utterance;
      });
    const last = this.saying.at(-1)!;
    const own = this.saying;
    const finish = () => {
      if (this.saying === own) this.finish();
    };
    last.onend = finish;
    for (const utterance of own) {
      utterance.onerror = finish;
      speechSynthesis.speak(utterance);
    }
    // Some voices never say that they are done.
    this.guard = window.setTimeout(() => this.stop(), secondsToSay(phrase) * 2000 + 2500);
  }

  /** Falls silent at once. */
  stop() {
    if (!live.speaking) return;
    if (this.saying.length > 0) speechSynthesis.cancel();
    this.finish();
  }

  private finish() {
    clearTimeout(this.guard);
    this.saying = [];
    live.speaking = false;
  }

  /** Two soft notes, for the panel to be looked at. */
  private chime(loudness: number) {
    this.context ??= new AudioContext();
    const { context } = this;
    void context.resume();
    const now = context.currentTime + 0.02;
    [740, 988].forEach((pitch, i) => {
      const at = now + i * 0.14;
      const tone = context.createOscillator();
      tone.type = "triangle";
      tone.frequency.value = pitch;
      const gain = context.createGain();
      gain.gain.setValueAtTime(0, at);
      gain.gain.linearRampToValueAtTime(CHIME * loudness, at + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0005, at + 0.26);
      tone.connect(gain).connect(context.destination);
      tone.start(at);
      tone.stop(at + 0.28);
    });
    live.speaking = true;
    this.guard = window.setTimeout(() => this.finish(), CHIME_TIME);
  }
}

export const voice = new Voice();
