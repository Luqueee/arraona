import { useId, useMemo, useState } from "react";
import { type CarId, type CarMod, useGame } from "@arraona/shared";
import { toggleFavorite, useDriverProfile } from "../model/profile";
import { specOf } from "@arraona/vehicles";
import { useMods } from "~/entities/actors";
import { CarProfile, CoveredCar } from "./car-profile";
import { CAR_COPY, CAR_IDS, PAINTS, paintOf, usePaints } from "~/entities/vehicle";

const number = new Intl.NumberFormat("es", { useGrouping: "always" });

interface Entry {
  carId: CarId;
  mod: CarMod | null;
}
const BUILT_IN: readonly Entry[] = CAR_IDS.map((carId) => ({ carId, mod: null }));

/** The side view a mod brings, or a dust sheet while there is none to show. */
function ModPicture({ mod: { picture, size }, paint }: { mod: CarMod; paint: string }) {
  const [missing, setMissing] = useState(false);
  if (!picture || missing) return <CoveredCar size={size} paint={paint} />;
  return <img className="car-profile" src={picture} alt="" onError={() => setMissing(true)} />;
}

function CarCard({ entry: { carId, mod }, group, chosen }: { entry: Entry; group: string; chosen: boolean }) {
  const paint = usePaints((paints) => paintOf(paints, carId, mod?.id ?? null));
  const id = useId();
  const { name, line } = CAR_COPY[carId];
  const { engine, size, frontDrive } = specOf(carId, mod);
  return (
    <label className="car">
      <input
        type="radio"
        name={group}
        checked={chosen}
        data-autofocus={chosen || undefined}
        aria-labelledby={`${id}name`}
        aria-describedby={`${id}line ${id}facts`}
        onChange={() => useGame.setState({ carId, modId: mod?.id ?? null })}
      />
      {mod ? <ModPicture mod={mod} paint={paint} /> : <CarProfile id={carId} paint={paint} />}
      <span className="car-name" id={`${id}name`}>
        {mod?.name ?? name}
      </span>
      <span className="car-line" id={`${id}line`}>
        {mod?.description ?? line}
      </span>
      <span className="car-facts" id={`${id}facts`}>
        <span>
          Motor <b>{engine.name}</b>
        </span>
        <span>
          Potencia <b>{engine.power} CV</b>
        </span>
        <span>
          Peso <b>{number.format(size.mass)} kg</b>
        </span>
        <span>
          Tracción <b>{frontDrive === 0 ? "Trasera" : frontDrive === 1 ? "Delantera" : "A las cuatro ruedas"}</b>
        </span>
      </span>
      {mod && (
        <span className="car-credit">
          Modelo de{" "}
          {mod.credit.url ? (
            <a href={mod.credit.url} target="_blank" rel="noreferrer">
              {mod.credit.author}
            </a>
          ) : (
            mod.credit.author
          )}
          , {mod.credit.license}
        </span>
      )}
    </label>
  );
}

const searchable = (text: string) =>
  text
    .normalize("NFD")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");

function useCatalog(query: string) {
  const mods = useMods((state) => state.mods);
  const cars = useMemo(() => {
    const entries = [...BUILT_IN, ...mods.map((mod): Entry => ({ carId: mod.base, mod }))];
    return entries.map((entry) => ({ entry, key: searchable(entry.mod?.name ?? CAR_COPY[entry.carId].name) }));
  }, [mods]);
  const terms = query.split(/\s+/).map(searchable).filter(Boolean);
  const matches = terms.length ? cars.filter(({ key }) => terms.every((term) => key.includes(term))) : cars;
  return { matches, total: cars.length };
}

function SearchIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
      <circle cx="10" cy="10" r="7" />
      <path d="m15 15 6 6" />
    </svg>
  );
}

function CarList({ carId, modId }: { carId: CarId; modId: string | null }) {
  const group = useId();
  const [query, setQuery] = useState("");
  const { matches, total } = useCatalog(query);

  return (
    <>
      <div className="garage-search">
        <SearchIcon />
        <input
          type="text"
          role="searchbox"
          aria-label="Buscar coche"
          placeholder="Buscar marca o modelo"
          autoComplete="off"
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            event.target.form?.scrollIntoView({ block: "start" });
          }}
          onKeyDown={(event) => {
            if (event.key === "Escape" && query) {
              event.preventDefault();
              setQuery("");
            }
          }}
        />
        {query && (
          <button type="button" className="button" onClick={() => setQuery("")}>
            Limpiar
          </button>
        )}
        <span role="status">{`${matches.length} de ${total}`}</span>
      </div>
      <fieldset>
        <legend className="unseen">Coche</legend>
        {!matches.length && <p className="note">No hay coches que coincidan con tu búsqueda.</p>}
        {matches.map(({ entry }) => (
          <CarCard
            key={entry.mod ? `mod:${entry.mod.id}` : entry.carId}
            entry={entry}
            group={group}
            chosen={entry.mod ? entry.mod.id === modId : modId === null && entry.carId === carId}
          />
        ))}
      </fieldset>
    </>
  );
}

export function CarScreen() {
  const carId = useGame((state) => state.carId);
  const modId = useGame((state) => state.modId);
  const paint = usePaints((paints) => paintOf(paints, carId, modId));
  const name = useId();
  const favoriteId = modId ? `mod:${modId}` : `car:${carId}`;
  const ready = useDriverProfile((state) => state.ready);
  const favorite = useDriverProfile((state) => state.favorites.includes(favoriteId));

  return (
    <form className="garage" onSubmit={(event) => event.preventDefault()}>
      <CarList carId={carId} modId={modId} />
      <button
        className="button garage-favorite my-3"
        type="button"
        disabled={!ready}
        aria-pressed={favorite}
        onClick={() => toggleFavorite(favoriteId)}
      >
        {favorite ? "Quitar de favoritos" : "Añadir a favoritos"}
      </button>
      <fieldset className="paints">
        <legend>
          Pintura: <b>{PAINTS.find(({ color }) => color === paint)?.name}</b>
        </legend>
        <div>
          {PAINTS.map(({ name: label, color }) => (
            <label key={color} title={label}>
              <input
                type="radio"
                name={`${name}paint`}
                value={color}
                checked={color === paint}
                aria-label={label}
                onChange={() => usePaints.setState({ [modId ?? carId]: color })}
              />
              <span style={{ background: color }} />
            </label>
          ))}
        </div>
      </fieldset>
    </form>
  );
}
