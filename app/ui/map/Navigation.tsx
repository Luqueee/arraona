import { useEffect, useLayoutEffect, useRef } from "react";
import { guide, prepareRoutes, stopRoute } from "../../game/nav/guide";
import { live } from "../../game/nav/live";
import { capital, orderOf, panelMetres } from "../../game/nav/phrases";
import { useNav } from "../../game/nav/store";
import type { Step } from "../../game/nav/steps";
import { useGame } from "../../game/state";
import { formatClock, formatLength, formatMinutes } from "../events";
import { onFrame } from "../frame";
import { themeAt } from "./mapTheme";
import { Prompt } from "../pad/PadGlyph";
import { StepArrow } from "./StepArrow";
import "./navigation.css";

/** The one after is only shown when it follows this soon, metres. */
const SOON = 160;

function titleOf(step: Step): string {
  if (step.kind === "arrive") return "Tu destino";
  if (step.street && step.kind !== "uturn") return step.street;
  return capital(orderOf(step).replace(/^en la rotonda, /, ""));
}

/** The next turn, how far it is, and when the player will be there. */
export function Navigation() {
  const active = useNav((state) => state.destination !== null);
  const playing = useGame((state) => state.phase === "playing");

  useEffect(() => {
    if (!active) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.code !== "KeyG" || event.repeat || event.ctrlKey || event.metaKey || event.altKey) return;
      if (event.target instanceof HTMLInputElement || useGame.getState().phase !== "playing") return;
      stopRoute();
    };
    window.addEventListener("keydown", onKeyDown);
    const stop = onFrame(guide);
    return () => {
      stop();
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [active]);

  useEffect(() => {
    if (playing) prepareRoutes();
  }, [playing]);

  return active && playing ? <Panel /> : null;
}

function Panel() {
  const theme = useGame((state) => themeAt(state.timeOfDay).id);
  const status = useNav((state) => state.status);
  const plan = useNav((state) => state.plan);
  const at = useNav((state) => state.step);
  const name = useNav((state) => state.destination?.name ?? "");
  const step = plan?.steps[at];
  const next = plan?.steps[at + 1];
  const soon = step && next && next.kind !== "arrive" && next.at - step.end < SOON ? next : null;

  const order = useRef<HTMLDivElement>(null);
  const pause = useRef<HTMLParagraphElement>(null);
  const distance = useRef<HTMLElement>(null);
  const clock = useRef<HTMLElement>(null);
  const minutes = useRef<HTMLElement>(null);
  const length = useRef<HTMLElement>(null);

  // As a layout effect it stops together with the elements it writes to.
  useLayoutEffect(() => {
    if (!plan) return;
    const write = (element: HTMLElement | null, text: string) => {
      if (element && element.textContent !== text) element.textContent = text;
    };
    const update = () => {
      const away = live.waiting
        ? "Vuelve al coche para seguir la ruta"
        : live.approaching
          ? "Ve hasta la línea azul"
          : "";
      pause.current!.hidden = away === "";
      order.current!.hidden = away !== "";
      write(pause.current, away);
      write(distance.current, live.distance < 15 ? "Ahora" : panelMetres(live.distance));
      write(clock.current, formatClock(useGame.getState().timeOfDay + live.secondsLeft / 3600));
      write(minutes.current, formatMinutes(live.secondsLeft));
      write(length.current, formatLength(Math.round(live.metresLeft / 10) * 10));
    };
    update();
    return onFrame(update);
  }, [plan]);

  const arrived = status === "arrived";
  return (
    <section className={`ui hud guide ${theme}`} aria-label={`Ruta a ${name}`}>
      <div className="guide-panel">
        {step ? (
          <>
            <div className="guide-order" ref={order}>
              <StepArrow step={step} />
              <p>
                {arrived ? (
                  <b className="guide-distance block text-[2.25rem] tabular-nums leading-[1.1]">Has llegado</b>
                ) : (
                  <b className="guide-distance block text-[2.25rem] tabular-nums leading-[1.1]" ref={distance} />
                )}
                <span className="guide-street font-bold text-[1.375rem] leading-[1.2] text-balance">
                  {arrived ? name : titleOf(step)}
                </span>
                {arrived && step.angle !== 0 && <span>A la {step.angle > 0 ? "izquierda" : "derecha"}</span>}
              </p>
            </div>
            <p className="guide-pause" ref={pause} hidden />
            {soon && !arrived && (
              <p className="guide-soon">
                luego <StepArrow step={soon} />
              </p>
            )}
          </>
        ) : (
          <p className="guide-pause" role="status">
            {status === "lost" ? "Desde aquí no hay calles que lleven allí" : "Buscando el camino"}
          </p>
        )}
      </div>
      {!arrived && (
        <div className="guide-foot swatch">
          {plan && (
            <>
              <p>
                <b ref={clock} /> <span>llegada</span>
              </p>
              <p>
                <b ref={minutes} />
              </p>
              <p>
                <b ref={length} />
              </p>
            </>
          )}
          <p className="guide-stop">
            <Prompt keys="G" /> <span>quitar</span>
          </p>
        </div>
      )}
    </section>
  );
}
