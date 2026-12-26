import { useLayoutEffect, useRef } from "react";
import { type CarSpec, specOf } from "@arraona/vehicles";
import { useFlight } from "@arraona/simulation";
import { diagnostics, room, useRace } from "~/shared/network";
import { runtime, useGame } from "@arraona/shared";
import { useMods } from "~/entities/actors";
import { ARC_STEPS, Dial, Digits, fillArc, writeDigits } from "../common/dial";
import { EventHud } from "./event-hud";
import { useActiveEvent } from "~/entities/event";
import { FlightHud } from "./flight-hud";
import { onFrame, Prompt } from "~/features/game-controls";
import { themeAt } from "~/shared/map-theme";
import { Social } from "~/features/social";

/** Revs below the limiter at which it is time to shift. */
const SHIFT_MARGIN = 500;
/** How much of the arc lies past the limiter. */
const HEADROOM = 1.03;

function useLampIndicator(key: "headlights" | "highBeams" | "fogLights" | "handbrake" | "signalLeft" | "signalRight") {
  const icon = useRef<SVGSVGElement>(null);
  useLayoutEffect(() => {
    let shown: boolean | undefined;
    return onFrame(() => {
      const active = runtime.car[key];
      if (active === shown) return;
      shown = active;
      icon.current!.toggleAttribute("data-on", active);
    });
  }, [key]);
  return icon;
}

function TurnSignals() {
  const left = useLampIndicator("signalLeft");
  const right = useLampIndicator("signalRight");
  return (
    <div className="turn-signals">
      <svg ref={left} viewBox="0 0 24 24" role="img" aria-label="Intermitente izquierdo">
        <path d="M2 12 12 3v5h10v8H12v5Z" />
      </svg>
      <svg ref={right} viewBox="0 0 24 24" role="img" aria-label="Intermitente derecho">
        <path d="M22 12 12 3v5H2v8h10v5Z" />
      </svg>
    </div>
  );
}

/** Speed and gear inside an arc of revs, with a finer one for the turbo in the cars that have it. */
function Dashboard({ spec }: { spec: CarSpec }) {
  const { redline, maxBoost } = spec.engine;
  const manual = useGame((state) => !room && state.transmission === "manual");
  const panel = useRef<HTMLDivElement>(null);
  const digits = useRef<HTMLSpanElement>(null);
  const gear = useRef<HTMLSpanElement>(null);
  const revs = useRef<SVGPathElement>(null);
  const boost = useRef<SVGPathElement>(null);
  const handbrake = useLampIndicator("handbrake");
  const lights = useLampIndicator("headlights");
  const high = useLampIndicator("highBeams");
  const fog = useLampIndicator("fogLights");

  useLayoutEffect(() => {
    let shownMode: typeof runtime.mode | undefined;
    let shownSpeed = -1;
    let shownGear = Number.NaN;
    let shownRevs = -1;
    let shownBoost = -1;
    let shownShift: boolean | undefined;
    return onFrame(() => {
      if (runtime.mode !== shownMode) {
        shownMode = runtime.mode;
        panel.current!.hidden = shownMode !== "car";
      }
      if (shownMode !== "car") return;
      const { car } = runtime;
      const kmh = Math.round(Math.abs(car.speed) * 3.6);
      if (kmh !== shownSpeed) {
        shownSpeed = kmh;
        writeDigits(digits.current!, kmh);
      }
      const steps = Math.round(Math.min(1, car.rpm / (redline * HEADROOM)) * ARC_STEPS);
      if (steps !== shownRevs) {
        shownRevs = steps;
        fillArc(revs.current!, steps);
      }
      if (maxBoost > 0) {
        const pressure = Math.round(Math.min(1, Math.max(0, car.boost / maxBoost)) * ARC_STEPS);
        if (pressure !== shownBoost) {
          shownBoost = pressure;
          fillArc(boost.current!, pressure);
        }
      }
      if (car.gear !== shownGear) {
        shownGear = car.gear;
        gear.current!.textContent = car.gear < 0 ? "R" : car.gear === 0 ? "N" : String(car.gear);
      }
      const shift = car.rpm >= redline - SHIFT_MARGIN;
      if (shift !== shownShift) {
        shownShift = shift;
        panel.current!.toggleAttribute("data-shift", shift);
      }
    });
  }, [redline, maxBoost]);

  return (
    <div ref={panel} className="speed" hidden>
      <Dial
        outer={revs}
        inner={maxBoost > 0 ? boost : undefined}
        redFrom={(redline - SHIFT_MARGIN) / (redline * HEADROOM)}
      >
        <TurnSignals />
        <div className="speed-readout">
          <Digits count={3} cells={digits} />
          <span className="gear">
            <span ref={gear} className="gear-value" />
            <abbr className="gear-label" title={manual ? "Manual" : "Automático"}>
              {manual ? "M" : "A"}
            </abbr>
          </span>
        </div>
        <span className="speed-unit">km/h</span>
        <div className="signs">
          <svg
            ref={handbrake}
            className="sign sign-handbrake"
            viewBox="0 0 24 24"
            role="img"
            aria-label="Freno de mano"
          >
            <circle cx="12" cy="12" r="7" />
            <path d="M4.2 5A10.5 10.5 0 0 0 4.2 19M19.8 5A10.5 10.5 0 0 1 19.8 19M10.2 15.6V8.6H12.6A2.1 2.1 0 0 1 12.6 12.8H10.2" />
          </svg>
          <svg ref={lights} className="sign sign-lights" viewBox="0 0 24 24" role="img" aria-label="Luces cortas">
            <path d="M12.5 5.5H14A6.5 6.5 0 0 1 14 18.5H12.5C11 15 11 9 12.5 5.5ZM8.5 7L3 8.4M7.8 12L2.5 13M8.5 17L3 18.4" />
          </svg>
          <svg ref={high} className="sign sign-high" viewBox="0 0 24 24" role="img" aria-label="Luces largas">
            <path d="M12.5 5.5H14A6.5 6.5 0 0 1 14 18.5H12.5C11 15 11 9 12.5 5.5ZM2 7H8M2 12H8M2 17H8" />
          </svg>
          <svg ref={fog} className="sign sign-lights" viewBox="0 0 24 24" role="img" aria-label="Antinieblas">
            <path d="M14 5.5H15A6.5 6.5 0 0 1 15 18.5H14C12 15 12 9 14 5.5ZM10 7L2 9M10 12L2 14M10 17L2 19M6 4C1 9 11 15 6 21" />
          </svg>
        </div>
      </Dial>
    </div>
  );
}

/** The average hides single hitches, so the worst frame of each second is shown next to it. */
function FpsCounter() {
  const rate = useRef<HTMLSpanElement>(null);
  const average = useRef<HTMLSpanElement>(null);
  const worst = useRef<HTMLSpanElement>(null);
  const network = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const ms = new Intl.NumberFormat("es", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
    let frames = 0;
    let longest = 0;
    let since = performance.now();
    let last = since;
    const write = (node: HTMLElement, value: string) => {
      if (node.textContent !== value) node.textContent = value;
    };
    return onFrame((now) => {
      frames++;
      longest = Math.max(longest, now - last);
      last = now;
      const elapsed = now - since;
      if (elapsed < 1000) return;
      write(rate.current!, String(Math.round((frames * 1000) / elapsed)));
      write(average.current!, ms.format(elapsed / frames));
      write(worst.current!, ms.format(longest));
      write(network.current!, diagnostics.sample());
      frames = 0;
      longest = 0;
      since = now;
    });
  }, []);
  return (
    <p className="fps">
      <span>
        <b ref={rate}>–</b> fps
      </span>
      <span>
        media <b ref={average}>–</b> ms
      </span>
      <span>
        peor <b ref={worst}>–</b> ms
      </span>
      <span
        ref={network}
        data-network=""
        className="basis-full whitespace-pre-line text-right text-xs leading-5 empty:hidden"
      />
    </p>
  );
}

export function Hud() {
  const playing = useGame((state) => state.phase === "playing");
  const streetName = useGame((state) => state.streetName);
  const hint = useGame((state) => state.hint);
  const status = useRace((race) => race.status);
  const showFps = useGame((state) => state.showFps);
  const carId = useGame((state) => state.carId);
  const modId = useGame((state) => state.modId);
  const mod = useMods(({ mods }) => mods.find(({ id }) => id === modId) ?? null);
  const theme = useGame((state) => themeAt(state.timeOfDay).id);
  const event = useActiveEvent();
  const flying = useFlight((state) => state.on);
  if (!playing) return null;

  return (
    <div className={`ui hud ${theme}`}>
      {(streetName || status) && !flying && (
        <p key={streetName} className="street swatch">
          {room ? status : [streetName, status].filter(Boolean).join(" · ")}
        </p>
      )}
      {event && <EventHud key={event.id} event={event} />}
      {showFps && <FpsCounter />}
      {/* Starts afresh with the other car: its readings are cached between frames. */}
      <Dashboard key={modId ?? carId} spec={specOf(carId, mod)} />
      <div className="hint" role="status">
        {hint && !room && (
          <p className="swatch">
            <Prompt keys="E" pad="triangle" /> {hint}
          </p>
        )}
      </div>
      <FlightHud />
      <Social />
    </div>
  );
}
