import { useEffect, useLayoutEffect, useRef } from "react";
import { GEARS, useFlight } from "../../game/player/flight";
import { runtime, useGame } from "../../game/state";
import { ARC_STEPS, Dial, fillArc } from "./Dial";
import { onFrame } from "../frame";
import { ask, cellsNear } from "../map/mapClient";
import { Prompt } from "../pad/PadGlyph";

/** How often the street below is looked up again while the ways down are on offer, ms. */
const SPOT_EVERY = 400;
/** A street farther away than this is not "here", metres. */
const SPOT_REACH = 150;
const NOTICE_TIME = 1800;

function Instruments() {
  const gear = useFlight((state) => state.gear);
  const streetName = useGame((state) => state.streetName);
  const height = useRef<HTMLSpanElement>(null);
  const speed = useRef<HTMLElement>(null);
  const pace = useRef<SVGPathElement>(null);

  useLayoutEffect(() => {
    let shownHeight = NaN;
    let shownSpeed = NaN;
    let shownPace = -1;
    return onFrame(() => {
      const { drone } = runtime;
      // Close to the ground every tenth counts.
      const metres = drone.height < 9.95 ? Math.round(drone.height * 10) / 10 : Math.round(drone.height);
      if (metres !== shownHeight) {
        shownHeight = metres;
        height.current!.textContent = metres < 10 ? metres.toFixed(1).replace(".", ",") : String(metres);
      }
      const velocity = Math.hypot(...drone.velocity);
      const kmh = Math.round(velocity * 3.6);
      if (kmh !== shownSpeed) {
        shownSpeed = kmh;
        speed.current!.textContent = String(kmh);
      }
      const steps = Math.round(Math.min(1, velocity / GEARS[gear]!.pace) * ARC_STEPS);
      if (steps !== shownPace) {
        shownPace = steps;
        fillArc(pace.current!, steps);
      }
    });
  }, [gear]);

  return (
    <div className="speed flight">
      <Dial outer={pace}>
        <p className="flight-place">{streetName || "Sabadell"}</p>
        <span ref={height} className="flight-height" />
        <span className="speed-unit">m de altura</span>
        <p className="flight-pace">
          <b ref={speed} /> km/h <span>{GEARS[gear]!.name}</span>
        </p>
      </Dial>
    </div>
  );
}

/** The two ways down. For the car it keeps looking for the lane below, as the address search does. */
function Offers() {
  const onFoot = useFlight((state) => state.onFoot);
  const spot = useFlight((state) => state.spot);

  useEffect(() => {
    if (onFoot) return;
    let current = true;
    const look = async () => {
      const [x, , z] = runtime.drone.position;
      const found = await ask("park", { cells: cellsNear(x, z), x, z, street: "" }).catch(() => null);
      if (current) useFlight.setState({ spot: found && found.distance < SPOT_REACH ? found : null });
    };
    void look();
    const timer = setInterval(look, SPOT_EVERY);
    return () => {
      current = false;
      clearInterval(timer);
    };
  }, [onFoot]);

  return (
    <>
      <p className="swatch">
        <Prompt keys="E" pad="triangle" /> {onFoot ? "Volver a donde estabas" : "Volver al coche"}
      </p>
      {onFoot || spot ? (
        <p className="swatch">
          <Prompt keys="R" pad="cross" /> Aterrizar aquí
          {!onFoot && spot!.street && <span className="flight-street">{spot!.street}</span>}
        </p>
      ) : (
        <p className="swatch">Aquí no hay calle para aterrizar</p>
      )}
      <p className="swatch">
        <Prompt keys="V" pad="l3" /> Seguir volando
      </p>
    </>
  );
}

/** What the drone shows in the air, and what it has to say on the ground. */
export function FlightHud() {
  const on = useFlight((state) => state.on);
  const offering = useFlight((state) => state.offering);
  const returning = useFlight((state) => state.returning);
  const bare = useFlight((state) => state.bare);
  const notice = useFlight((state) => state.notice);

  useEffect(() => {
    document.documentElement.toggleAttribute("data-bare", bare);
    return () => document.documentElement.removeAttribute("data-bare");
  }, [bare]);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => useFlight.setState({ notice: null }), NOTICE_TIME);
    return () => clearTimeout(timer);
  }, [notice]);

  return (
    <>
      {on && <Instruments />}
      <div className="hint" role="status">
        {notice && <p className="swatch">{notice}</p>}
        {offering && <Offers />}
        {on && !offering && !returning && (
          <p className="swatch">
            <Prompt keys="V" pad="l3" /> Bajar
          </p>
        )}
      </div>
    </>
  );
}
