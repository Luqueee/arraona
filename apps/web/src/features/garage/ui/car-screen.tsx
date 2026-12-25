import { useId, useState } from "react";
import { type CarId, useGame } from "@arraona/shared";
import { toggleFavorite, useDriverProfile } from "../model/profile";
import { type Entry, useCatalog } from "../model/catalog";
import { specOf } from "@arraona/vehicles";
import { useMods } from "~/entities/actors";
import { CarProfile, CoveredCar } from "./car-profile";
import { CAR_COPY, PAINTS, paintOf, usePaints } from "~/entities/vehicle";

const number = new Intl.NumberFormat("es", { useGrouping: "always" });

function Picture({ carId, mod }: Entry) {
  const paint = usePaints((paints) => paintOf(paints, carId, mod?.id ?? null));
  const [missing, setMissing] = useState(false);
  const picture = mod ? mod.picture : `/race-cars/${carId}/preview.webp`;
  if (!picture || missing)
    return mod ? <CoveredCar size={mod.size} paint={paint} /> : <CarProfile id={carId} paint={paint} />;
  return <img className="car-profile" src={picture} alt="" onError={() => setMissing(true)} />;
}

const seconds = new Intl.NumberFormat("es", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <span>
      {label} <b>{value}</b>
    </span>
  );
}

function Facts({ carId, mod }: Entry) {
  const measured = useMods((state) => state.performance[mod?.id ?? carId]);
  const { engine, size, frontDrive, gearbox } = specOf(carId, mod);
  return (
    <span className="car-facts">
      {measured && <Stat label="0–100 km/h" value={`${seconds.format(measured.sprint)} s`} />}
      {measured && <Stat label="Velocidad punta" value={`${Math.round(measured.top)} km/h`} />}
      <Stat label="Potencia" value={`${engine.power} CV`} />
      <Stat label="Peso" value={`${number.format(size.mass)} kg`} />
      <Stat label="Tracción" value={frontDrive === 0 ? "Trasera" : frontDrive === 1 ? "Delantera" : "Integral"} />
      <Stat label="Cambio" value={`${gearbox.gears.length} marchas`} />
    </span>
  );
}

function CarCard({ entry: { carId, mod }, group, chosen }: { entry: Entry; group: string; chosen: boolean }) {
  const id = useId();
  const { name, line } = CAR_COPY[carId];
  const { engine } = specOf(carId, mod);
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
      <Picture carId={carId} mod={mod} />
      <span className="car-name" id={`${id}name`}>
        {mod?.name ?? name}
      </span>
      <span className="car-line" id={`${id}line`}>
        {mod?.description ?? line}
      </span>
      <span id={`${id}facts`}>
        <b>{engine.name}</b>
        <Facts carId={carId} mod={mod} />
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

function QuickCars({ onDrive }: { onDrive: () => void }) {
  const { matches } = useCatalog("");
  const car = useGame((state) => state.carId);
  const selected = useGame((state) => state.modId);
  const [preview, setPreview] = useState<Entry | null>(null);
  const current = ({ mod, carId }: Entry) => (mod ? selected === mod.id : !selected && car === carId);
  const entry = preview ?? matches.find((item) => current(item.entry))?.entry ?? matches[0]!.entry;
  const { carId, mod } = entry;

  return (
    <div className="quick-layout">
      <div
        className="sheet-body quick-cars"
        onKeyDown={(event) => {
          if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
          event.preventDefault();
          const buttons = [...event.currentTarget.querySelectorAll("button")];
          const at = buttons.indexOf(event.target as HTMLButtonElement);
          buttons[(at + (event.key === "ArrowDown" ? 1 : -1) + buttons.length) % buttons.length]?.focus();
        }}
      >
        {matches.map(({ entry: item }) => (
          <button
            key={item.mod ? `mod:${item.mod.id}` : item.carId}
            type="button"
            aria-current={current(item)}
            data-autofocus={current(item) || undefined}
            onFocus={() => setPreview(item)}
            onPointerMove={(event) => event.currentTarget.focus({ preventScroll: true })}
            onClick={() => {
              useGame.setState({ carId: item.carId, modId: item.mod?.id ?? null });
              onDrive();
            }}
          >
            {item.mod?.name ?? CAR_COPY[item.carId].name}
            {current(item) && <small>Actual</small>}
          </button>
        ))}
      </div>
      <section className="quick-preview" aria-live="polite">
        <h3>{mod?.name ?? CAR_COPY[carId].name}</h3>
        <p>{specOf(carId, mod).engine.name}</p>
        <Picture key={mod?.id ?? carId} {...entry} />
        <Facts {...entry} />
        <small>Prestaciones simuladas en pista</small>
      </section>
    </div>
  );
}

export function CarScreen({ onDrive }: { onDrive?: () => void }) {
  return onDrive ? <QuickCars onDrive={onDrive} /> : <Garage />;
}

function Garage() {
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
