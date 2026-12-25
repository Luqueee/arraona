import type { ReactNode } from "react";
import { restoreStreet, useDamage } from "@arraona/simulation";
import { LANES, launch, onTrack, useGame } from "@arraona/shared";
import { Dialog, Prompt, Wordmark } from "~/features/game-controls";
import { CarScreen } from "~/features/garage";
import { leaveEvent, startEvent } from "~/entities/event";
import { COMMON_SHEETS, Menu, type MenuItem } from "./menu";

export function PauseMenu({
  onResume,
  onQuit,
  notice,
}: {
  onResume: () => void;
  onQuit: () => void;
  notice: ReactNode;
}) {
  const streetName = useGame((state) => state.streetName);
  const intact = useDamage((state) => state.broken === 0);
  const eventItems = useEventItems(onResume);
  const quickGarage = useGame((state) => state.quickGarage);
  if (quickGarage) return <QuickGarage onResume={onResume} />;

  return (
    <Dialog label="Pausa" className="ui bolt" onClose={onResume}>
      {notice ?? <Wordmark className="wordmark wordmark-small" />}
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

function QuickGarage({ onResume }: { onResume: () => void }) {
  return (
    <Dialog label="Cambiar de coche" className="ui sheet quick-garage" onClose={onResume}>
      <header className="sheet-head">
        <h2>Cambiar de coche</h2>
        <button type="button" className="button" onClick={onResume}>
          Cancelar <Prompt keys="Esc" pad="circle" />
        </button>
      </header>
      <CarScreen onDrive={onResume} />
      <p className="key-help">
        <Prompt keys={["↑", "↓"]} pad="cursor" /> elegir <Prompt keys="Intro" pad="cross" /> conducir
      </p>
    </Dialog>
  );
}

function useEventItems(onResume: () => void): MenuItem[] {
  const eventId = useGame((state) => state.eventId);
  return eventId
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
}
