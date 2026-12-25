import type { RefObject } from "react";

import type { Route } from "~/entities/map";
import { Prompt } from "~/features/game-controls";

import type { MapActions } from "../controls/map-types";
import { ZOOM_STEP } from "../controls/viewport";
/** Offers map movement and closing controls. */
export function MapTools({ actions, picked }: { actions: MapActions; picked: boolean }) {
  return (
    <div className="map-tools swatch">
      <button type="button" className="button" aria-label="Acercar" onClick={() => actions.zoom(ZOOM_STEP, false)}>
        +
      </button>
      <button type="button" className="button" aria-label="Alejar" onClick={() => actions.zoom(1 / ZOOM_STEP, false)}>
        −
      </button>
      <button type="button" className="button" onClick={actions.centre}>
        Centrar <Prompt keys="0" pad={picked ? [] : "triangle"} />
      </button>
      <button type="button" className="button" onClick={actions.close}>
        Cerrar <Prompt keys="M" pad="circle" />
      </button>
    </div>
  );
}
/** Shows the map scale and feature legend. */
export function MapLegend({
  route,
  ruler,
  rulerText,
}: {
  route: Route | null;
  ruler: RefObject<HTMLDivElement | null>;
  rulerText: RefObject<HTMLSpanElement | null>;
}) {
  return (
    <div className="map-legend swatch">
      <div ref={ruler} className="ruler">
        <span ref={rulerText} />
      </div>
      <ul>
        {route ? <li className="key-route">Recorrido</li> : <li className="key-event">Prueba</li>}
        <li className="key-road">Calzada</li>
        <li className="key-avenue">Vía principal</li>
        <li className="key-pedestrian">Peatonal</li>
        <li className="key-green">Parque</li>
        <li className="key-water">Agua</li>
        <li className="key-landmark">Edificio destacado</li>
        <li className="key-traffic">Tráfico</li>
      </ul>
    </div>
  );
}
