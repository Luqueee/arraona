import { useGame } from "@arraona/shared";
import { formatClock, formatLength, formatMinutes } from "~/entities/event";
import * as CityMap from "~/entities/map";
import { Prompt } from "~/features/game-controls";
import * as Navigation from "~/shared/navigation";

import type { MapActions, Picked } from "../controls/map-types";
interface Props {
  way: ReturnType<typeof Navigation.useNav.getState>["preview"];
  destination: ReturnType<typeof Navigation.useNav.getState>["destination"];
  picked: Picked | null;
  route: CityMap.Route | null;
  actions: MapActions;
}
/** Preview the route before the player commits to it. */
function RoutePreview({ way, route, actions }: Pick<Props, "route" | "actions"> & { way: NonNullable<Props["way"]> }) {
  return (
    <div className="map-pick swatch" role="status">
      <p>
        <b>
          {way.plan
            ? `${formatMinutes(way.plan.seconds)} (${formatLength(way.plan.length)})`
            : way.failed
              ? "Ninguna calle lleva allí"
              : "Buscando el camino"}
        </b>
        <span>
          A {way.to.name}
          {way.plan?.via && `, por ${way.plan.via}`}.
          {way.plan && ` Llegas a las ${formatClock(useGame.getState().timeOfDay + way.plan.seconds / 3600)}.`}
          {route && " Abandonas la prueba."}
        </span>
      </p>
      {way.plan && (
        <button type="button" className="button button-main" onClick={actions.accept}>
          Empezar ruta <Prompt keys="Intro" pad="cross" />
        </button>
      )}
      <button type="button" className="button" onClick={actions.other}>
        Aparecer allí <Prompt pad="triangle" />
      </button>
    </div>
  );
}
/** Present only actions available for the selected street or event. */
function Selection({ picked, route, actions }: Pick<Props, "route" | "actions"> & { picked: Picked }) {
  return (
    <div className="map-pick swatch" role="status">
      <p>
        {picked.kind === "event" ? (
          <>
            <b>{picked.event.name}</b>
            <span>Prueba de {formatLength(picked.event.length * picked.event.laps)}</span>
          </>
        ) : picked.parking ? (
          <>
            <b>{picked.parking.street || "Calle sin nombre"}</b>
            <span>
              Te deja a {Math.round(picked.parking.distance)} m del punto.{route && " Abandonas la prueba."}
            </span>
          </>
        ) : (
          <span>No hay ninguna calle con coches cerca.</span>
        )}
      </p>
      {(picked.kind === "event" || picked.parking) && (
        <>
          <button type="button" className="button button-main" onClick={actions.accept}>
            {picked.kind === "event" ? "Empezar" : "Cómo llegar"} <Prompt keys="Intro" pad="cross" />
          </button>
          <button type="button" className="button" onClick={actions.other}>
            {picked.kind === "event" ? "Cómo llegar" : "Aparecer allí"} <Prompt pad="triangle" />
          </button>
        </>
      )}
    </div>
  );
}
/** Choose the preview, selection or active route in that order. */
export function MapPanels({ way, destination, picked, route, actions }: Props) {
  if (way) return <RoutePreview way={way} route={route} actions={actions} />;
  if (picked) return <Selection picked={picked} route={route} actions={actions} />;
  if (!destination) return null;
  return (
    <div className="map-pick swatch">
      <p>
        <b>Ruta a {destination.name}</b>
        <span>
          Quedan {formatLength(Navigation.live.metresLeft)}, {formatMinutes(Navigation.live.secondsLeft)}.
        </span>
      </p>
      <button type="button" className="button" onClick={Navigation.stopRoute}>
        Quitar ruta <Prompt keys="G" pad="l1" />
      </button>
    </div>
  );
}
