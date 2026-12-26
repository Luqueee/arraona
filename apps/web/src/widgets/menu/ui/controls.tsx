import { useId, useRef, useState } from "react";
import { usePad, type PadKey, PadGlyph, Prompt, PadDrawing, PadTest } from "~/features/game-controls";

interface Row {
  action: string;
  keys?: string[];
  pad?: PadKey[];
  /** Said after the pad's button. */
  how?: string;
}

const GROUPS: { title: string; rows: Row[] }[] = [
  {
    title: "Al volante",
    rows: [
      { action: "Acelerar", keys: ["W"], pad: ["r2"] },
      { action: "Frenar y marcha atrás", keys: ["S"], pad: ["l2"] },
      { action: "Girar", keys: ["A", "D"], pad: ["leftStick"] },
      { action: "Freno de mano", keys: ["Espacio"], pad: ["cross"] },
      { action: "Subir marcha", keys: ["X"], pad: ["r1"] },
      { action: "Bajar marcha", keys: ["Q"], pad: ["l1"] },
      { action: "Cambiar de cámara", keys: ["C"], pad: ["circle"] },
      { action: "Mirar atrás", keys: ["B"], pad: ["r3"], how: "pulsar el stick" },
      { action: "Luces cortas", keys: ["H"], pad: ["up"] },
      { action: "Luces largas", keys: ["J"] },
      { action: "Antinieblas delanteros", keys: ["U"] },
      { action: "Intermitente izquierdo / derecho", keys: ["I", "P"] },
      { action: "Luces de emergencia", keys: ["O"] },
      { action: "Cambiar de coche", keys: ["K"], pad: ["down"], how: "dar un toque" },
      { action: "Volver a la calzada", keys: ["R"], pad: ["down"], how: "mantener" },
      { action: "Radio: emisora siguiente", keys: ["N"], pad: ["right"] },
      { action: "Radio: emisora anterior", pad: ["left"] },
      { action: "Salir del coche", keys: ["E"], pad: ["triangle"] },
      { action: "Despegar con el dron", keys: ["V"], pad: ["l3"], how: "mantener pulsado el stick" },
    ],
  },
  {
    title: "A pie",
    rows: [
      { action: "Caminar", keys: ["W", "A", "S", "D"], pad: ["leftStick"] },
      { action: "Correr", keys: ["Mayús"], pad: ["leftStick"], how: "a fondo" },
      { action: "Saltar", keys: ["Espacio"], pad: ["cross"] },
      { action: "Entrar al coche", keys: ["E"], pad: ["triangle"] },
      { action: "Despegar con el dron", keys: ["V"], pad: ["l3"], how: "pulsar el stick" },
    ],
  },
  {
    title: "En el aire",
    rows: [
      { action: "Volar", keys: ["W", "A", "S", "D"], pad: ["leftStick"] },
      { action: "Subir", keys: ["Espacio"], pad: ["r2"] },
      { action: "Bajar", keys: ["Mayús"], pad: ["l2"] },
      { action: "Más rápido", keys: ["X", "Rueda"], pad: ["r1"] },
      { action: "Más lento", keys: ["Q", "Rueda"], pad: ["l1"] },
      { action: "Elegir dónde bajar", keys: ["V"], pad: ["l3"], how: "pulsar el stick" },
      { action: "Volver al coche", keys: ["E"], pad: ["triangle"], how: "tras elegir bajar" },
      { action: "Aterrizar aquí", keys: ["R"], pad: ["cross"], how: "tras elegir bajar" },
      { action: "Quitar y poner los letreros", keys: ["H"], pad: ["up"] },
    ],
  },
  {
    title: "Siempre",
    rows: [
      { action: "Mirar alrededor", keys: ["Ratón"], pad: ["rightStick"] },
      { action: "Alejar la cámara", keys: ["Rueda"] },
      { action: "Mapa", keys: ["M"], pad: ["touchpad", "share"] },
      { action: "Ir a una dirección", keys: ["T"], pad: ["square"], how: "en el mapa" },
      { action: "Buscar en el mapa abierto", keys: ["/"], pad: ["square"] },
      { action: "Quitar la ruta", keys: ["G"], pad: ["l1"], how: "en el mapa" },
      { action: "Panel de la radio", keys: ["L"], pad: ["square"] },
      { action: "Pausa", keys: ["Esc"], pad: ["options"] },
    ],
  },
];

function Table({ device }: { device: "keys" | "pad" }) {
  return (
    <table className="controls">
      {GROUPS.map(({ title, rows }) => (
        <tbody key={title}>
          <tr>
            <th scope="rowgroup" colSpan={2}>
              {title}
            </th>
          </tr>
          {rows.map(({ action, keys, pad, how }) => {
            const has = device === "keys" ? keys : pad;
            return (
              has && (
                <tr key={action}>
                  <th scope="row">{action}</th>
                  <td>
                    {device === "keys"
                      ? keys!.map((key) => <kbd key={key}>{key}</kbd>)
                      : pad!.map((key) => <PadGlyph key={key} pad={key} />)}{" "}
                    {device === "pad" && how}
                  </td>
                </tr>
              )
            );
          })}
        </tbody>
      ))}
    </table>
  );
}

const TABS = { keys: "Teclado y ratón", pad: "Mando", test: "Probar mando" };
type Tab = keyof typeof TABS;

export function Controls() {
  const [tab, setTab] = useState<Tab>(() => usePad.getState().device);
  const onPad = usePad((state) => state.device === "pad");
  const name = useId();
  const page = useRef<HTMLDivElement>(null);
  return (
    <>
      <div className="segments controls-tabs" role="radiogroup" aria-label="Qué controles" data-tabs>
        {(Object.keys(TABS) as Tab[]).map((id) => (
          <label key={id}>
            <input type="radio" name={name} checked={tab === id} onChange={() => setTab(id)} />
            <span>{TABS[id]}</span>
          </label>
        ))}
      </div>
      {/* Focusable, so the arrow keys scroll the text straight away. */}
      <div ref={page} className="controls-page" tabIndex={0} data-autofocus role="region" aria-label={TABS[tab]}>
        {tab === "test" ? (
          <PadTest
            onLeave={() => {
              setTab("pad");
              page.current!.focus();
            }}
          />
        ) : (
          <>
            {onPad && (
              <p className="note">
                <Prompt pad={["l1", "r1"]} /> cambian de página.
              </p>
            )}
            {tab === "pad" && <PadDrawing />}
            <Table device={tab} />
            <p className="note">
              {tab === "keys" && "Las flechas valen igual que W, A, S y D. "}
              Subir y bajar marcha solo cuenta con el cambio manual. En una prueba, volver a la calzada te deja en el
              último control.
            </p>
          </>
        )}
      </div>
    </>
  );
}
