import { useMods } from "~/entities/actors";

interface Credit {
  name: string;
  author: string;
  license: string;
  url: string;
  /** What was altered, when the licence asks to say so. */
  changes?: string;
}

/** Shown wherever the map is, as the data licences require. */
export const ATTRIBUTION =
  "Datos: ©\u00a0colaboradores de OpenStreetMap (ODbL) · ©\u00a0Institut Cartogràfic i Geològic de Catalunya (CC\u00a0BY\u00a04.0) · ©\u00a0Dirección General del Catastro · ©\u00a0Ajuntament de Sabadell";

/** Credited even if a slice forgets to list them. */
const CITY_DATA: Credit[] = [
  {
    name: "Cartografía, ortofoto y LiDAR de Cataluña",
    author: "Institut Cartogràfic i Geològic de Catalunya (ICGC)",
    license: "CC BY 4.0",
    url: "https://www.icgc.cat/",
  },
  {
    name: "Cartografía catastral INSPIRE",
    author: "Dirección General del Catastro",
    license: "Reutilización con cita de la fuente",
    url: "https://www.catastro.hacienda.gob.es/webinspire/index.html",
  },
  {
    name: "OpenStreetMap",
    author: "Colaboradores de OpenStreetMap",
    license: "ODbL 1.0",
    url: "https://www.openstreetmap.org/copyright",
  },
];

const DATA_SOURCE = /\bicgc\b|cartogràfic|catastro|cadastr|openstreetmap|ajuntament|mapillary/i;

const slices = import.meta.glob<Credit[]>("../credits/**/*.json", { eager: true, import: "default" });

function collect(): { data: Credit[]; assets: Credit[] } {
  const seen = new Set<string>();
  const data = [...CITY_DATA];
  const assets: Credit[] = [];
  for (const credit of Object.values(slices).flat()) {
    const key = `${credit.name}\n${credit.url}`;
    if (seen.has(key)) continue;
    seen.add(key);
    (DATA_SOURCE.test(`${credit.name} ${credit.author}`) ? data : assets).push(credit);
  }
  return { data, assets };
}

const { data, assets } = collect();

function CreditList({ title, credits }: { title: string; credits: Credit[] }) {
  return (
    <section className="credits">
      <h3>{title}</h3>
      <ul>
        {credits.map(({ name, author, license, url, changes }) => (
          <li key={`${name}\n${url}`}>
            {url ? (
              <a href={url} target="_blank" rel="noreferrer">
                {name}
              </a>
            ) : (
              <span>{name}</span>
            )}
            <span>{author}</span>
            <span className="license">{license}</span>
            {changes && <span className="changes">{changes}</span>}
          </li>
        ))}
      </ul>
    </section>
  );
}

export function Credits() {
  const mods = useMods((state) => state.mods);
  return (
    <>
      <p className="note">
        Arraona es una obra original. Las calles, los edificios y el relieve son los de Sabadell y proceden de datos
        abiertos, adaptados para el juego; los personajes y los comercios son inventados.
      </p>
      {mods.length > 0 && (
        <CreditList title="Coches añadidos" credits={mods.map(({ name, credit }) => ({ name, ...credit }))} />
      )}
      <CreditList title="Datos de la ciudad" credits={data} />
      {assets.length > 0 && <CreditList title="Materiales y tipografía" credits={assets} />}
    </>
  );
}
