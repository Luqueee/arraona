import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { DrivingEvent } from "../../game/contracts";
import { runtime, useGame } from "../../game/state";
import { formatSeconds, formatTime, MEDAL_NAMES } from "../events";
import { onFrame } from "../frame";
import { ask, cellsNear } from "../map/mapClient";

const GO_SECONDS = 0.9;

function setText(element: HTMLElement, text: string) {
  if (element.textContent !== text) element.textContent = text;
}

const NO_STREETS: string[] = [];

/** The street of each delivery. Empty until known, and for the other events, which only count. */
function useDeliveryStreets({ kind, checkpoints }: DrivingEvent): string[] {
  const [streets, setStreets] = useState(NO_STREETS);
  useEffect(() => {
    if (kind !== "delivery") return;
    let current = true;
    const cells = [...new Set(checkpoints.flatMap(({ x, z }) => cellsNear(x, z, 25)))];
    ask("streets", { cells, points: checkpoints.map(({ x, z }) => ({ x, z })) }).then(
      (names) => {
        if (current) setStreets(names);
      },
      // The panel then says "Próxima entrega", which is enough to drive by.
      () => {},
    );
    return () => {
      current = false;
    };
  }, [kind, checkpoints]);
  return streets;
}

/** What the driver needs during an event: big count, running time, progress, next checkpoint and gap to the record. */
export function EventHud({ event }: { event: DrivingEvent }) {
  const streets = useDeliveryStreets(event);
  const call = useRef<HTMLDivElement>(null);
  const callText = useRef<HTMLParagraphElement>(null);
  const briefing = useRef<HTMLParagraphElement>(null);
  const time = useRef<HTMLParagraphElement>(null);
  const lap = useRef<HTMLElement>(null);
  const checkpoint = useRef<HTMLElement>(null);
  const next = useRef<HTMLSpanElement>(null);
  const distance = useRef<HTMLElement>(null);
  const delta = useRef<HTMLParagraphElement>(null);
  const deltaValue = useRef<HTMLElement>(null);
  const deltaWord = useRef<HTMLSpanElement>(null);

  // As a layout effect it stops together with the elements it writes to.
  useLayoutEffect(() => {
    const { checkpoints, laps, kind } = event;
    const still = window.matchMedia("(prefers-reduced-motion: reduce)");
    let shownCall = "";
    let shownTenths = -1;
    let shownNext = -1;
    let shownLap = -1;
    let shownMetres = -1;
    let shownDelta: number | null | undefined;

    return onFrame(() => {
      const { run } = runtime;
      const { eventPhase } = useGame.getState();

      let big = "";
      if (eventPhase === "countdown") big = run.countdown > 0 ? String(Math.ceil(run.countdown)) : "";
      else if (eventPhase === "finished") big = "¡Meta!";
      else if (run.time < GO_SECONDS) big = "¡Ya!";
      if (big !== shownCall) {
        shownCall = big;
        call.current!.hidden = big === "";
        callText.current!.textContent = big;
        // Once moving, the call must not hide more road than it has to.
        briefing.current!.hidden = eventPhase !== "countdown";
        if (big && !still.matches)
          callText.current!.animate(
            [
              { scale: 1.35, opacity: 0 },
              { scale: 1, opacity: 1 },
            ],
            {
              duration: 220,
              easing: "cubic-bezier(0.2, 0.8, 0.3, 1)",
            },
          );
      }

      const tenths = Math.floor(run.time * 10);
      if (tenths !== shownTenths) {
        shownTenths = tenths;
        time.current!.textContent = formatTime(run.time, 1);
      }

      if (run.next !== shownNext || run.lap !== shownLap) {
        shownNext = run.next;
        shownLap = run.lap;
        const last = run.next >= checkpoints.length - 1;
        setText(checkpoint.current!, `${Math.min(run.next + 1, checkpoints.length)} de ${checkpoints.length}`);
        if (lap.current) setText(lap.current, `${run.lap} de ${laps}`);
        const street = streets[run.next];
        setText(
          next.current!,
          kind === "delivery"
            ? street
              ? `Entrega en ${street}`
              : "Próxima entrega"
            : !last
              ? "Próximo control"
              : run.lap < laps
                ? "Fin de vuelta"
                : "Meta",
        );
      }

      const metres = run.distance < 100 ? Math.round(run.distance) : Math.round(run.distance / 5) * 5;
      if (metres !== shownMetres) {
        shownMetres = metres;
        distance.current!.textContent = `${metres} m`;
      }

      if (run.delta !== shownDelta) {
        shownDelta = run.delta;
        delta.current!.hidden = shownDelta === null;
        if (shownDelta !== null) {
          const ahead = shownDelta <= 0;
          delta.current!.dataset.state = ahead ? "ahead" : "behind";
          deltaValue.current!.textContent = `${ahead ? "−" : "+"}${formatSeconds(Math.abs(shownDelta))}`;
          deltaWord.current!.textContent = ahead ? "Por delante" : "Por detrás";
        }
      }
    });
  }, [event, streets]);

  return (
    <>
      <section className="run" aria-label={event.name}>
        <div className="run-panel swatch">
          <div className="run-row">
            {event.kind === "circuit" && (
              <p className="run-cell">
                Vuelta <b ref={lap} />
              </p>
            )}
            <p className="run-time" ref={time} />
            <p className="run-cell">
              {event.kind === "delivery" ? "Entrega" : "Control"} <b ref={checkpoint} />
            </p>
          </div>
          <p className="run-next">
            <span ref={next} /> <b ref={distance} />
          </p>
        </div>
        <p className="delta" ref={delta} role="status" hidden>
          <b ref={deltaValue} /> <span ref={deltaWord} />
        </p>
      </section>
      <div className="call" ref={call} hidden>
        <div className="call-cloth swatch">
          <p className="call-text" ref={callText} />
          <p className="call-name" ref={briefing}>
            {event.name}
            <span>
              {MEDAL_NAMES.gold} {formatTime(event.medals.gold)}
            </span>
          </p>
        </div>
      </div>
    </>
  );
}
