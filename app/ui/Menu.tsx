import { type ReactNode, useEffect, useRef, useState } from "react";
import { PEOPLE } from "../game/character/people";
import { CarScreen } from "./CarScreen";
import { Controls } from "./Controls";
import { Credits } from "./Credits";
import { Dialog } from "./Dialog";
import { DriverProfile } from "./DriverProfile";
import { Prompt } from "./pad/PadGlyph";
import { PersonScreen } from "./PersonScreen";
import { Settings } from "./Settings";

interface Action {
  label: string;
  run: () => void;
  disabled?: boolean;
}
interface Sheet {
  label: string;
  sheet: ReactNode;
  /** text: plain reading, scrolled with the arrows. wide: lays itself out over the free space. */
  layout?: "text" | "wide";
}
export type MenuItem = Action | Sheet;

export const COMMON_SHEETS: Sheet[] = [
  { label: "Coche", sheet: <CarScreen /> },
  { label: "Perfil de piloto", sheet: <DriverProfile /> },
  // With one person there is nothing to choose.
  ...(PEOPLE.length > 1 ? [{ label: "Personaje", sheet: <PersonScreen />, layout: "wide" as const }] : []),
  { label: "Ajustes", sheet: <Settings /> },
  { label: "Controles", sheet: <Controls /> },
  { label: "Créditos", sheet: <Credits />, layout: "text" },
];

/** A list of actions and of sheets that open beside it. The first entry takes the focus and is set larger. */
export function Menu({ items }: { items: MenuItem[] }) {
  const [opened, setOpened] = useState<string | null>(null);
  const list = useRef<HTMLUListElement>(null);
  const current = items.find((item): item is Sheet => "sheet" in item && item.label === opened);

  // On window so the arrows still work after a click on the scene has dropped the focus.
  useEffect(() => {
    if (opened) return;
    const onKeyDown = (event: KeyboardEvent) => {
      const buttons = [...list.current!.querySelectorAll<HTMLButtonElement>("button:enabled")];
      const at = buttons.findIndex((button) => button === document.activeElement);
      const count = buttons.length;
      let next: number;
      if (event.key === "ArrowDown") next = (at + 1) % count;
      else if (event.key === "ArrowUp") next = at < 0 ? count - 1 : (at + count - 1) % count;
      else if (event.key === "Home") next = 0;
      else if (event.key === "End") next = count - 1;
      else return;
      event.preventDefault();
      buttons[next]!.focus();
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [opened]);

  useEffect(() => list.current!.querySelector("button")!.focus(), []);

  return (
    <>
      <ul className="menu" ref={list}>
        {items.map((item, i) => (
          <li key={item.label}>
            <button
              type="button"
              data-autofocus={i === 0 || undefined}
              aria-haspopup={"sheet" in item ? "dialog" : undefined}
              aria-expanded={"sheet" in item ? item === current : undefined}
              disabled={"run" in item && item.disabled}
              onClick={"sheet" in item ? () => setOpened(item.label) : item.run}
              onPointerMove={(event) => event.currentTarget.focus({ preventScroll: true })}
            >
              {item.label}
            </button>
          </li>
        ))}
      </ul>
      {current && (
        <Dialog
          label={current.label}
          className={current.layout === "wide" ? "sheet sheet-wide" : "sheet"}
          onClose={() => setOpened(null)}
        >
          <header className="sheet-head">
            <h2>{current.label}</h2>
            <button type="button" className="button" onClick={() => setOpened(null)}>
              Volver <Prompt keys="Esc" pad="circle" />
            </button>
          </header>
          {current.layout === "text" ? (
            // Focusable, so the arrow keys scroll the text straight away.
            <div className="sheet-body" tabIndex={0} data-autofocus role="region" aria-label={current.label}>
              {current.sheet}
            </div>
          ) : (
            <div className="sheet-body">{current.sheet}</div>
          )}
        </Dialog>
      )}
    </>
  );
}
