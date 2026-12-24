import { type KeyboardEvent, type RefObject, useEffect, useEffectEvent, useId, useMemo, useRef, useState } from "react";
import type { AddressFile } from "../../game/contracts";
import { useGame } from "../../game/state";
import { loadAddresses, type Parking, searchAddress, type Suggestion } from "./addresses";
import { ask, atEdge, cellsNear } from "./mapClient";
import { Prompt } from "../pad/PadGlyph";

/** A place about to be jumped to: the door and where the car would stand. */
export interface Preview {
  x: number;
  z: number;
  parking: Parking | null;
}

/** From here on the car is not "in front" of the door, metres. */
const IN_FRONT = 30;
/** A street cut by the edge of the map has its last door about this close to it, metres. */
const EDGE = 45;
/** Offered before anything has been typed. */
const PLACES = ["Ajuntament", "Mercat Central", "Teatre La Faràndula", "Museu d'Art", "Vapor Turull"];
const MISSING = { absent: "no existe", outside: "no está en el mapa" };

function arrival({ kind }: Suggestion, parking: Parking | null): string {
  if (!parking) return "No hay ninguna calle con coches cerca.";
  const street = parking.street || "la calle más cercana";
  const metres = Math.round(parking.distance);
  if (parking.detour) return `Aquí no llegan los coches: te deja en ${street}, a ${metres} m.`;
  if (kind === "landmark") return `Te deja en ${street}.`;
  return metres > IN_FRONT ? `Hasta la puerta no llegan los coches: te deja a ${metres} m.` : "Te deja delante.";
}

interface AddressSearchProps {
  input: RefObject<HTMLInputElement | null>;
  autoFocus: boolean;
  onPreview: (preview: Preview | null) => void;
  /** Shows the way to `name`, a place whose door is at `door`. */
  onRoute: (name: string, door: { x: number; z: number }, parking: Parking) => void;
  onJump: (parking: Parking) => void;
}

export function AddressSearch({ input, autoFocus, onPreview, onRoute, onJump }: AddressSearchProps) {
  const inEvent = useGame((state) => state.eventId !== null);
  const [file, setFile] = useState<AddressFile | null>(null);
  const [failed, setFailed] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const id = useId();

  const suggestions = useMemo(
    () => (file ? searchAddress(file, query, (x, z) => atEdge(x, z, EDGE)) : []),
    [file, query],
  );
  const chosen = suggestions[active];
  /** Where the car would stand. Enter may come before the answer, and then waits for it. */
  const asking = useRef<Promise<Parking | null>>(Promise.resolve(null));
  const [answer, setAnswer] = useState<{ to: Suggestion; parking: Parking | null; text: string } | null>(null);
  const current = answer?.to === chosen ? answer : null;
  const parking = current?.parking ?? null;
  const showPreview = useEffectEvent(onPreview);

  useEffect(() => {
    if (!chosen) {
      asking.current = Promise.resolve(null);
      showPreview(null);
      return;
    }
    let wanted = true;
    const { x, z, street } = chosen;
    showPreview({ x, z, parking: null });
    const settle = (found: Parking | null, text: string) => {
      if (!wanted) return null;
      setAnswer({ to: chosen, parking: found, text });
      showPreview({ x, z, parking: found });
      return found;
    };
    asking.current = ask("park", { cells: cellsNear(x, z), x, z, street }).then(
      (found) => settle(found, arrival(chosen, found)),
      () => settle(null, "No se ha podido cargar el plano de esa zona."),
    );
    return () => {
      wanted = false;
    };
  }, [chosen]);

  const load = () => {
    if (file) return;
    setFailed(false);
    loadAddresses().then(setFile, () => setFailed(true));
  };

  const jump = () => {
    void asking.current.then((found) => found && onJump(found));
  };

  const route = () => {
    if (!chosen) return;
    const { label, x, z } = chosen;
    void asking.current.then((found) => {
      if (!found) return;
      onRoute(label, { x, z }, found);
      // The suggestions would cover the way.
      change("");
    });
  };

  const change = (text: string) => {
    setQuery(text);
    setActive(0);
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.nativeEvent.isComposing) return;
    const count = suggestions.length;
    if (event.key === "ArrowDown" && count > 0) setActive((active + 1) % count);
    else if (event.key === "ArrowUp" && count > 0) setActive((active + count - 1) % count);
    else if (event.key === "Enter") route();
    else if (event.key === "Escape" && query !== "") change("");
    else return;
    event.preventDefault();
  };

  const asked = query.trim();
  return (
    <div className="search swatch" role="search">
      <div className="search-field">
        <input
          ref={input}
          type="text"
          role="combobox"
          aria-label="Buscar una dirección"
          aria-autocomplete="list"
          aria-expanded={suggestions.length > 0}
          aria-controls={`${id}-list`}
          aria-activedescendant={chosen && `${id}-${active}`}
          placeholder="Calle y número, o un edificio"
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
          enterKeyHint="go"
          data-autofocus={autoFocus || undefined}
          value={query}
          onFocus={load}
          onChange={(event) => change(event.target.value)}
          onKeyDown={onKeyDown}
        />
        <span className="search-key" aria-hidden="true">
          <Prompt keys="/" pad="square" />
        </span>
      </div>
      <ul id={`${id}-list`} role="listbox" aria-label="Direcciones" hidden={suggestions.length === 0}>
        {suggestions.map(({ label, missing }, i) => (
          <li
            key={label}
            id={`${id}-${i}`}
            role="option"
            aria-selected={i === active}
            // Keeps the caret in the box.
            onPointerDown={(event) => event.preventDefault()}
            onClick={() => setActive(i)}
            onDoubleClick={route}
          >
            {label}
            {missing && (
              <span>
                {" "}
                (el {missing.number} {MISSING[missing.reason]})
              </span>
            )}
          </li>
        ))}
      </ul>
      {file && asked === "" && (
        <ul className="search-places" aria-label="Sitios">
          {PLACES.filter((place) => file.landmarks.some(({ name }) => name === place)).map((place) => (
            <li key={place}>
              <button
                type="button"
                className="button"
                onClick={() => {
                  change(place);
                  input.current!.focus();
                }}
              >
                {place}
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="search-foot" hidden={asked === "" && !failed}>
        <p role="status">
          {failed
            ? "No se han podido cargar las direcciones."
            : chosen
              ? current && `${current.text}${inEvent && parking ? " Abandonas la prueba." : ""}`
              : file && asked !== ""
                ? `Nada en el mapa se llama «${asked}».`
                : ""}
        </p>
        {failed && (
          <button type="button" className="button" onClick={load}>
            Reintentar
          </button>
        )}
        {parking && (
          <span className="search-go">
            <button type="button" className="button button-main" onClick={route}>
              Cómo llegar <Prompt keys="Intro" pad="cross" />
            </button>
            <button type="button" className="button" onClick={jump}>
              Aparecer allí
            </button>
          </span>
        )}
      </div>
    </div>
  );
}
