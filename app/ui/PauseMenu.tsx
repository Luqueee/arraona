import { restoreStreet, useDamage } from "../game/destruction/restore";
import { LANES, launch, onTrack } from "../game/mode";
import { useGame } from "../game/state";
import { Dialog } from "./Dialog";
import { leaveEvent, startEvent } from "./events";
import { COMMON_SHEETS, Menu, type MenuItem } from "./Menu";
import { Prompt } from "./pad/PadGlyph";
import { Wordmark } from "./Wordmark";
import "./ui.css";

export function PauseMenu({ onResume, onQuit }: { onResume: () => void; onQuit: () => void }) {
  const streetName = useGame((state) => state.streetName);
  const eventId = useGame((state) => state.eventId);
  const intact = useDamage((state) => state.broken === 0);

  const eventItems: MenuItem[] = eventId
    ? [
        { label: "Reiniciar prueba", run: () => startEvent(eventId) },
        {
          label: "Abandonar prueba",
          run: () => {
            leaveEvent();
            onResume();
          },
        },
      ]
    : [];

  return (
    <Dialog label="Pausa" className="ui bolt" onClose={onResume}>
      <Wordmark className="wordmark wordmark-small" />
      <h1 className="bolt-title">Pausa</h1>
      <p className="tagline">{streetName}</p>
      <Menu
        items={[
          { label: "Continuar", run: onResume },
          ...eventItems,
          ...(onTrack
            ? [
                {
                  label: "Cambiar de zona",
                  sheet: (
                    <>
                      <h2>Zona de pruebas</h2>
                      <p>Vuelve a la salida con los coches y objetos restaurados.</p>
                      <Menu
                        items={LANES.map(({ x, name }) => ({
                          label: name,
                          run: () => {
                            restoreStreet();
                            useGame.setState({ jump: launch(x) });
                            onResume();
                          },
                        }))}
                      />
                    </>
                  ),
                },
              ]
            : []),
          {
            label: onTrack ? "Restaurar objetos" : "Restaurar la calle",
            disabled: intact,
            run: () => {
              restoreStreet();
              onResume();
            },
          },
          ...COMMON_SHEETS,
          {
            label: "Salir al menú",
            run: () => {
              leaveEvent();
              onQuit();
            },
          },
        ]}
      />
      <p className="key-help">
        <Prompt keys={["↑", "↓"]} pad="cursor" /> elegir <Prompt keys="Intro" pad="cross" /> aceptar{" "}
        <Prompt keys="Esc" pad="circle" /> continuar
      </p>
    </Dialog>
  );
}
