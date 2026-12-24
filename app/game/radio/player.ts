import { live } from "../nav/live";
import { runtime, useGame, whereabouts } from "../state";
import { countClick, findNearby, refresh, type Station } from "./directory";
import { type RadioState, useRadio } from "./store";
import { CarSpeakers, type Place } from "./speakers";
import { readTitle } from "./titles";

/** A station that has not made a sound by then is skipped, milliseconds. */
const PATIENCE = 7000;
/** Turning the dial past stations does not open them all. */
const SETTLE = 250;
/** The radio works on its own slow clock, never in the frame loop. */
const TICK = 200;
/** Sound that stands still this long means the connection was lost. */
const STUCK = 4000;
/** After playing this long, a new cut starts counting from zero. */
const STEADY = 30_000;
const RECONNECTIONS = 2;
/** This many dead stations in a row are no longer the fault of the stations. */
const MOST_DEAD = 4;
/** A paused stream is dropped after this, so nothing is downloaded behind a long pause. */
const HOLD = 20_000;
/** A routed stream that stays at digital zero this long is one the browser refuses to hand over. */
const MUTE = 3000;
const TITLE_INTERVAL = 40_000;
/** From the network coming back to the radio trying it, milliseconds. */
const BACK_ONLINE = 1500;
/** What the audio graph of the game takes off everything, for the streams that go past it. */
const MIX = 0.7;
/** The same streams while the voice of the route speaks. */
const UNDER_VOICE = 0.22;
/** On foot, metres from the car. */
const EARSHOT = 28;

type Outcome = "playing" | "error" | "timeout" | "blocked";

interface Stream {
  element: HTMLAudioElement;
  /** Null when it plays past the audio graph, with volume as the only control. */
  source: MediaElementAudioSourceNode | null;
  events: AbortController;
}

const set = (change: Partial<RadioState>) => useRadio.setState(change);

class RadioPlayer {
  /** The camera is inside the car. Written by Gameplay. */
  inside = false;
  private speakers: CarSpeakers | null = null;
  private stream: Stream | null = null;
  /** The list the dial moves along: whichever the station was picked from. */
  private queue: Station[] | null = null;
  private direction: 1 | -1 = 1;
  /** Counts what the player asked for, so that late answers to older wishes are ignored. */
  private wish = 0;
  private connecting = false;
  /** Searches for a list of stations under way; until they end there is nothing to connect to. */
  private searches = 0;
  /** Did not answer in this visit; the dial skips them. */
  private readonly dead = new Set<string>();
  /** Streams that go silent through the audio graph although their server allows it. */
  private readonly unroutable = new Set<string>();
  private deadInARow = 0;
  private cuts = 0;
  private clock: number | undefined;
  private holdTimer: number | undefined;
  /** When the current stream started, when it last moved, and where it was. */
  private startedAt = 0;
  private movedAt = 0;
  private position = 0;
  private heard = false;
  private nextTitle = Infinity;

  constructor() {
    if (typeof window === "undefined") return;
    useGame.subscribe((state, before) => {
      if (state.phase !== before.phase) this.follow();
    });
    window.addEventListener("online", () => {
      this.dead.clear();
      this.deadInARow = 0;
      // The first requests after the network returns tend to fail.
      setTimeout(() => useRadio.getState().status === "failed" && this.retune(), BACK_ONLINE);
    });
    // The capture phase runs before the game acts on the same key.
    for (const gesture of ["pointerdown", "keydown", "padpress"])
      window.addEventListener(gesture, () => useRadio.getState().status === "blocked" && this.retune(), true);
  }

  /** The audio graph of the game is ready: from now on stations that allow it go through it. */
  attach(context: AudioContext, output: AudioNode) {
    this.speakers = new CarSpeakers(context, output);
    // Started before the graph existed: again, through it.
    if (this.stream || this.connecting) this.retune();
  }

  detach() {
    this.drop();
    this.speakers = null;
  }

  switch(on: boolean) {
    const { station } = useRadio.getState();
    if (!on) {
      this.wish++;
      this.drop();
      set({ on, status: "idle", title: "", notice: { title: "Radio apagada", detail: "" } });
      this.follow();
    } else if (station) this.tune(station);
    else {
      set({ on });
      void this.step(1);
    }
  }

  setVolume(volume: number) {
    set({ volume });
    this.level();
  }

  /** Puts a station on the dial. `queue` is the list it was picked from. */
  tune(station: Station, queue = this.queue) {
    this.queue = queue;
    this.dead.delete(station.id);
    this.deadInARow = 0;
    this.cuts = 0;
    this.show(station, station.place);
  }

  /** The next station of the list, or the previous one. The first press only turns the radio on. */
  async step(direction: 1 | -1) {
    const { on, station } = useRadio.getState();
    this.direction = direction;
    this.deadInARow = 0;
    this.cuts = 0;
    if (!on && station) return this.tune(station);
    const wish = ++this.wish;
    this.drop();
    set({ on: true, status: "tuning", title: "" });
    this.hiss();
    if (!this.queue) {
      let stations = await this.searchNearby();
      if (wish !== this.wish) return;
      if (stations.length === 0) stations = useRadio.getState().favourites;
      if (stations.length === 0)
        return this.giveUp("El directorio de emisoras no responde", "Prueba otra vez dentro de un rato.");
      this.queue = stations;
    }
    const next = this.neighbour();
    this.show(next, next.place);
  }

  private async searchNearby(): Promise<Station[]> {
    this.searches++;
    const stations = await findNearby().catch(() => []);
    this.searches--;
    return stations;
  }

  /** The one beside the current station that has not failed yet. */
  private neighbour(): Station {
    const queue = this.queue!;
    const { station } = useRadio.getState();
    const count = queue.length;
    const { direction } = this;
    let at = queue.findIndex(({ id }) => id === station?.id);
    if (at < 0 && direction < 0) at = 0;
    for (let i = 0; i < count; i++) {
      at = (at + direction + count) % count;
      if (!this.dead.has(queue[at]!.id)) return queue[at]!;
    }
    this.dead.clear();
    return queue[(at + direction + count) % count]!;
  }

  private show(station: Station, detail: string) {
    this.wish++;
    this.drop();
    set({ on: true, station, status: "tuning", title: "", notice: { title: station.name, detail } });
    this.hiss();
    this.follow();
  }

  private hiss() {
    this.level();
    this.speakers?.startStatic();
  }

  /** The same station again. */
  private retune() {
    this.wish++;
    this.drop();
    const { station } = useRadio.getState();
    if (!station) return void this.step(1);
    set({ status: "tuning", title: "", notice: { title: station.name, detail: station.place } });
    this.follow();
  }

  private giveUp(title: string, detail: string) {
    this.wish++;
    this.drop();
    const offline = !navigator.onLine;
    set({
      status: "failed",
      title: "",
      notice: offline
        ? { title: "Sin conexión a internet", detail: "La radio volverá cuando vuelva la red." }
        : { title, detail },
    });
  }

  /** How the car sounds from where the player is, or null out of earshot. */
  private place(): Place | null {
    if (runtime.mode === "car") return { inside: this.inside, distance: 0 };
    const [x, y, z] = whereabouts();
    const [carX, carY, carZ] = runtime.car.position;
    const distance = Math.hypot(x - carX, y - carY, z - carZ);
    return distance < EARSHOT ? { inside: false, distance: distance / EARSHOT } : null;
  }

  /** Brings the stream in line with the game: playing, held during a pause or out of earshot, or gone. */
  private follow() {
    const { on, station, status } = useRadio.getState();
    const playing = on && useGame.getState().phase === "playing";
    if (!playing) {
      clearInterval(this.clock);
      this.clock = undefined;
    } else this.clock ??= window.setInterval(this.tick, TICK);
    if (this.searches > 0) return;

    if (!playing || !station || !this.place()) {
      if (this.connecting) {
        this.wish++;
        this.drop();
      }
      if (!this.stream || this.holdTimer !== undefined) return;
      this.stream.element.pause();
      this.holdTimer = window.setTimeout(() => this.drop(), HOLD);
      return;
    }
    if (this.stream) {
      if (this.holdTimer === undefined) return;
      clearTimeout(this.holdTimer);
      this.holdTimer = undefined;
      this.movedAt = performance.now();
      this.level();
      this.stream.element.play().catch(() => undefined);
    } else if (!this.connecting && status !== "failed" && status !== "blocked") void this.connect(station);
  }

  private async connect(station: Station) {
    const wish = ++this.wish;
    const current = () => wish === this.wish;
    this.connecting = true;
    set({ status: "tuning" });
    const settled = Promise.withResolvers<void>();
    setTimeout(settled.resolve, SETTLE);
    await settled.promise;
    if (!current()) return;
    let outcome = await this.open(station.stream, current);
    if (!current()) return;
    if (outcome === "error" && navigator.onLine) {
      // Stations move; the directory knows where to.
      const today = await refresh(station.id, AbortSignal.timeout(PATIENCE / 2)).catch(() => undefined);
      if (!current()) return;
      if (today && today.stream !== station.stream) {
        this.remember(today);
        outcome = await this.open(today.stream, current);
        if (!current()) return;
      }
    }
    this.connecting = false;
    if (outcome === "playing") {
      this.speakers?.stopStatic();
      this.startedAt = this.movedAt = performance.now();
      this.position = 0;
      this.heard = false;
      this.nextTitle = this.stream!.source ? this.startedAt : Infinity;
      this.deadInARow = 0;
      set({ status: "playing" });
      if (this.cuts === 0) countClick(station.id);
      this.announce(station);
    } else if (outcome === "blocked") {
      this.speakers?.stopStatic();
      set({
        status: "blocked",
        notice: { title: station.name, detail: "Haz clic o pulsa una tecla para oír la radio." },
      });
    } else this.skip(station);
  }

  /** The station's address has changed. */
  private remember(today: Station) {
    const update = (station: Station) => (station.id === today.id ? { ...station, stream: today.stream } : station);
    this.queue = this.queue && this.queue.map(update);
    useRadio.setState(({ station, favourites }) => ({
      station: station && update(station),
      favourites: favourites.map(update),
    }));
  }

  /** Says that a station is dead and moves on. */
  private async skip(station: Station): Promise<void> {
    if (!navigator.onLine) return this.giveUp("", "");
    this.dead.add(station.id);
    if (++this.deadInARow >= MOST_DEAD)
      return this.giveUp("Ninguna emisora responde", "Puede que falle la conexión. Prueba otra vez.");
    const failed = `«${station.name}» no responde`;
    if (!this.queue) {
      const wish = ++this.wish;
      set({ notice: { title: failed, detail: "Busco otra emisora." } });
      const nearby = await this.searchNearby();
      if (wish !== this.wish) return;
      if (nearby.length === 0) return this.giveUp(failed, "Tampoco responde el directorio de emisoras.");
      this.queue = nearby;
    }
    const next = this.neighbour();
    if (next.id === station.id) return this.giveUp(failed, "Elige otra emisora.");
    this.show(next, `${failed}.`);
  }

  /** Tries a stream through the audio graph and, if its server does not allow that, on its own. */
  private async open(url: string, current: () => boolean): Promise<Outcome> {
    const deadline = performance.now() + PATIENCE;
    const routes = this.speakers?.running && !this.unroutable.has(url) ? [true, false] : [false];
    let outcome: Outcome = "error";
    for (const routed of routes) {
      outcome = await this.start(url, routed, deadline - performance.now());
      if (!current()) return outcome;
      if (outcome === "playing") return outcome;
      this.close();
      if (outcome !== "error") return outcome;
    }
    return outcome;
  }

  private start(url: string, routed: boolean, patience: number): Promise<Outcome> {
    const element = new Audio();
    const events = new AbortController();
    const { signal } = events;
    // Without permission from the server this makes the load fail; without this, the graph would get silence.
    if (routed) element.crossOrigin = "anonymous";
    element.src = url;
    const source = routed ? this.speakers!.connect(element) : null;
    this.stream = { element, source, events };
    this.level();
    const { promise, resolve } = Promise.withResolvers<Outcome>();
    setTimeout(resolve, patience, "timeout");
    element.addEventListener("error", () => resolve("error"), { signal });
    element.addEventListener("timeupdate", () => element.currentTime > 0 && resolve("playing"), { signal });
    element.play().catch((cause: DOMException) => cause.name === "NotAllowedError" && resolve("blocked"));
    return promise;
  }

  private close() {
    if (!this.stream) return;
    const { element, source, events } = this.stream;
    this.stream = null;
    events.abort();
    source?.disconnect();
    element.pause();
    // The only way to make the browser hang up.
    element.removeAttribute("src");
    element.load();
  }

  /** Hangs up and forgets whatever was being tried. */
  private drop() {
    clearTimeout(this.holdTimer);
    this.holdTimer = undefined;
    this.connecting = false;
    this.nextTitle = Infinity;
    this.close();
    this.speakers?.stopStatic();
  }

  private readonly tick = () => {
    this.follow();
    this.level();
    const { stream } = this;
    if (!stream || this.connecting || this.holdTimer !== undefined) return;
    const now = performance.now();
    const { element, source } = stream;
    if (element.currentTime !== this.position) {
      this.position = element.currentTime;
      this.movedAt = now;
    }
    if (element.error || element.ended || now - this.movedAt > STUCK) return this.reconnect();
    if (now - this.startedAt > STEADY) this.cuts = 0;
    if (source && !this.heard) {
      this.heard = this.speakers!.hears(source);
      if (!this.heard && now - this.startedAt > MUTE) {
        this.unroutable.add(element.src);
        return this.retune();
      }
    }
    if (now > this.nextTitle) {
      this.nextTitle = now + TITLE_INTERVAL;
      void this.askTitle(element.src);
    }
  };

  /** The line was cut: the same station again, and after a few times another one. */
  private reconnect() {
    const station = useRadio.getState().station!;
    this.cuts++;
    this.wish++;
    this.drop();
    if (this.cuts > RECONNECTIONS || !navigator.onLine) return void this.skip(station);
    set({ status: "tuning", title: "", notice: { title: station.name, detail: "Se ha cortado. Vuelvo a conectar." } });
    this.hiss();
    this.follow();
  }

  private async askTitle(url: string) {
    const wish = this.wish;
    const title = await readTitle(url);
    if (wish !== this.wish) return;
    if (title === null) this.nextTitle = Infinity;
    else if (title !== useRadio.getState().title) set({ title });
  }

  /** Volume and tone for where the player is. */
  private level() {
    const place = this.place();
    if (!place) return;
    const { volume } = useRadio.getState();
    this.speakers?.place(place, volume);
    if (this.stream && !this.stream.source)
      this.stream.element.volume =
        CarSpeakers.loudness(place, volume) * useGame.getState().volume ** 2 * MIX * (live.speaking ? UNDER_VOICE : 1);
  }

  /** Name and buttons for the media keys and the lock screen. */
  private announce({ name, place }: Station) {
    if (!("mediaSession" in navigator)) return;
    const { mediaSession } = navigator;
    mediaSession.metadata = new MediaMetadata({ title: name, artist: place });
    mediaSession.setActionHandler("pause", () => this.switch(false));
    mediaSession.setActionHandler("nexttrack", () => void this.step(1));
    mediaSession.setActionHandler("previoustrack", () => void this.step(-1));
  }
}

export const radio = new RadioPlayer();
