import { useState } from "react";
import { useDriverProfile } from "../game/multiplayer/profile";
import { setSocialName, useSocial } from "../game/multiplayer/social";
import { useMods } from "../game/vehicle/mods";
import { CAR_COPY, CAR_IDS } from "./garage";

function formatTime(ms: number) {
  const total = Math.floor(ms);
  return `${Math.floor(total / 60000)}:${String(Math.floor(total / 1000) % 60).padStart(2, "0")}.${String(total % 1000).padStart(3, "0")}`;
}

export function DriverProfile() {
  const name = useSocial((state) => state.name);
  const [draft, setDraft] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const { races, finishes, victories, bestTimes, favorites, ready } = useDriverProfile();
  const mods = useMods((state) => state.mods);
  if (!ready) return <p role="status">Perfil no disponible. Conéctate a la ciudad para sincronizarlo.</p>;
  const cars = [
    ...CAR_IDS.map((id) => ({ id: `car:${id}`, name: CAR_COPY[id].name })),
    ...mods.map((mod) => ({ id: `mod:${mod.id}`, name: mod.name })),
  ];
  const favoriteNames = favorites.map((id) => cars.find((car) => car.id === id)?.name ?? id.replace(/^(car|mod):/, ""));
  return (
    <section className="driver-profile max-w-[42rem]" aria-label="Perfil de piloto">
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (!draft?.trim()) return;
          setSocialName(draft);
          setDraft(null);
          setSaved(true);
        }}
      >
        <label className="block mb-2" htmlFor="driver-name">
          Nombre de piloto
        </label>
        <div className="flex flex-wrap gap-2">
          <input
            className="p-[0.6rem] font-[inherit] max-w-full"
            id="driver-name"
            value={draft ?? name}
            maxLength={24}
            required
            data-autofocus
            onChange={(event) => {
              setDraft(event.target.value);
              setSaved(false);
            }}
          />
          <button className="button" type="submit">
            Guardar nombre
          </button>
        </div>
        {saved && <p role="status">Nombre guardado.</p>}
      </form>
      <h3 className="mt-6 mb-2 mx-0">Estadísticas de carreras</h3>
      <dl className="m-0 p-0 list-none">
        <div className="flex justify-between gap-4 py-[0.35rem]">
          <dt>Carreras disputadas</dt>
          <dd className="m-0 font-bold">{races}</dd>
        </div>
        <div className="flex justify-between gap-4 py-[0.35rem]">
          <dt>Finalizadas</dt>
          <dd className="m-0 font-bold">{finishes}</dd>
        </div>
        <div className="flex justify-between gap-4 py-[0.35rem]">
          <dt>Victorias</dt>
          <dd className="m-0 font-bold">{victories}</dd>
        </div>
      </dl>
      <h3 className="mt-6 mb-2 mx-0">Mejores tiempos</h3>
      {Object.keys(bestTimes).length ? (
        <ul className="m-0 p-0 list-none">
          {Object.entries(bestTimes).map(([course, time]) => (
            <li className="flex justify-between gap-4 py-[0.35rem]" key={course}>
              <span>{course}</span>
              <b>{formatTime(time)}</b>
            </li>
          ))}
        </ul>
      ) : (
        <p>Aún no has terminado ninguna carrera.</p>
      )}
      <h3 className="mt-6 mb-2 mx-0">Vehículos favoritos</h3>
      {favoriteNames.length ? (
        <ul className="m-0 p-0 list-none">
          {favoriteNames.map((name, index) => (
            <li className="flex justify-between gap-4 py-[0.35rem]" key={favorites[index]}>
              {name}
            </li>
          ))}
        </ul>
      ) : (
        <p>Marca tus favoritos en el garaje.</p>
      )}
    </section>
  );
}
