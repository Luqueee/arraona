import { useEffect, useState } from "react";
import type { DrivingEvent } from "../../game/contracts";
import { readRecord } from "../../game/player/records";
import { type EventResult, useGame } from "../../game/state";
import { useCells } from "../../game/world/cells";
import { Dialog, usePointerRelease } from "../Dialog";
import { formatSeconds, formatTime, leaveEvent, MEDAL_NAMES, MEDALS, startEvent } from "../events";
import { Menu } from "../Menu";
import { Spool } from "./Spool";
import { Trials } from "../Trials";
import { Wordmark } from "../Wordmark";
import "../ui.css";

/** Milliseconds the finish line stays on screen before the results cover it. */
const FINISH_HOLD = 1400;

/** Shows itself once an event ends; mount it for the whole game. */
export function Results() {
  const events = useCells((state) => state.events);
  const result = useGame((state) =>
    state.phase === "playing" && state.eventPhase === "finished" ? state.result : null,
  );
  const [shown, setShown] = useState<EventResult | null>(null);

  useEffect(() => {
    if (!result) return;
    const timer = setTimeout(() => setShown(result), FINISH_HOLD);
    return () => {
      clearTimeout(timer);
      setShown(null);
    };
  }, [result]);

  const event = events.find(({ id }) => id === shown?.eventId);
  if (!shown || shown !== result || !event) return null;
  return <ResultsDialog event={event} result={shown} />;
}

function ResultsDialog({ event, result }: { event: DrivingEvent; result: EventResult }) {
  const { time, medal, record, collisions } = result;
  const [best] = useState(() => readRecord(event.id)?.time ?? null);
  usePointerRelease();
  // MEDALS runs from best to worst, so the one to chase comes just before the one earned.
  const goal = medal ? MEDALS[MEDALS.indexOf(medal) - 1] : MEDALS.at(-1);

  return (
    <Dialog label="Resultado" className="ui bolt results" onClose={leaveEvent}>
      <Wordmark className="wordmark wordmark-small" />
      <h1 className="bolt-title">{event.name}</h1>

      <div className="result">
        <Spool medal={medal} className="result-spool" />
        <p className="result-time">{formatTime(time)}</p>
        <p className="result-medal">{medal ? `Bobina de ${MEDAL_NAMES[medal].toLowerCase()}` : "Sin bobina"}</p>
      </div>

      <dl className="result-facts">
        <div>
          <dt>Récord</dt>
          <dd>{record ? <strong>Nuevo récord</strong> : best === null ? "–" : formatTime(best)}</dd>
        </div>
        <div>
          <dt>Choques</dt>
          <dd>{collisions === 0 ? "Ninguno" : collisions}</dd>
        </div>
        {goal && (
          <div>
            <dt>Para {goal === "bronze" ? "el bronce" : goal === "silver" ? "la plata" : "el oro"}</dt>
            <dd>{formatSeconds(Math.max(0.01, time - event.medals[goal]))} s menos</dd>
          </div>
        )}
      </dl>

      <Menu
        items={[
          { label: "Repetir", run: () => startEvent(event.id) },
          { label: "Otra prueba", sheet: <Trials onStart={startEvent} />, layout: "wide" },
          { label: "Conducir libremente", run: leaveEvent },
        ]}
      />
    </Dialog>
  );
}
