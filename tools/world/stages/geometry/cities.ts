// Names and coordinates of the world's cities, for finding the radio stations of one: the directory only knows positions.
import type { City } from "../../../../apps/web/src/shared/radio/directory";

const LEAST_POPULATION = 100_000;
/** Spanish first; then the languages in which someone may type, or the city itself is called, something else. */
const LANGUAGES = ["es", "ca", "en", "fr", "de", "it", "pt"];
/** Cities named in one request: all at once takes longer than the service allows. */
const BATCH = 800;

type Row<Names extends string> = Record<Names, { value: string }>;
interface Answer<Names extends string> {
  results: { bindings: Row<Names>[] };
}

async function wikidata<Names extends string>(query: string, cache: string): Promise<Row<Names>[]> {
  const file = Bun.file(`data/cache/${cache}`);
  if (await file.exists()) return ((await file.json()) as Answer<Names>).results.bindings;
  const response = await fetch("https://query.wikidata.org/sparql", {
    method: "POST",
    headers: { Accept: "application/sparql-results+json", "User-Agent": "Arraona/0.1 (driving game; city names)" },
    body: new URLSearchParams({ query }),
  });
  if (!response.ok) throw new Error(`Wikidata: HTTP ${response.status}`);
  const text = await response.text();
  // Parse before caching: an answer that ran out of time is cut short.
  const { results } = JSON.parse(text) as Answer<Names>;
  await Bun.write(file, text);
  return results.bindings;
}

const places = await wikidata<"c" | "at" | "pop">(
  `SELECT ?c (SAMPLE(?ll) AS ?at) (MAX(?p) AS ?pop) WHERE {
    ?c wdt:P31/wdt:P279* wd:Q515; wdt:P1082 ?p; wdt:P625 ?ll. FILTER(?p > ${LEAST_POPULATION})
  } GROUP BY ?c`,
  "cities.json",
);
const labels = new Map(places.map(({ c }) => [c.value, new Map<string, string>()]));
for (let from = 0; from < places.length; from += BATCH) {
  const batch = places.slice(from, from + BATCH).map(({ c }) => `<${c.value}>`);
  const rows = await wikidata<"c" | "code" | "name">(
    `SELECT ?c (LANG(?name) AS ?code) ?name WHERE {
      VALUES ?c { ${batch.join(" ")} } ?c rdfs:label ?name.
      FILTER(LANG(?name) IN (${LANGUAGES.map((code) => `"${code}"`).join(", ")}))
    }`,
    `cities-names-${from}.json`,
  );
  for (const { c, code, name } of rows) labels.get(c.value)!.set(code.value, name.value);
}

const cities = places
  .sort((a, b) => Number(b.pop.value) - Number(a.pop.value))
  .map(({ c, at }): City => {
    const [lon, lat] = at.value.match(/-?[\d.]+/g)!.map((degrees) => Math.round(Number(degrees) * 100) / 100);
    const byLanguage = labels.get(c.value)!;
    const names = LANGUAGES.map((code) => byLanguage.get(code)).filter((name) => name !== undefined);
    return [...new Set(names), lat!, lon!];
  })
  .filter(({ length }) => length > 2);

const json = JSON.stringify(cities);
await Bun.write("public/world/cities.json", json);
console.log(
  `${cities.length} cities, ${Math.round(json.length / 1000)} kB, ${Math.round(Bun.gzipSync(json).length / 1000)} kB compressed`,
);
for (const name of [
  "Londres",
  "Múnich",
  "München",
  "Lyon",
  "Tokio",
  "Sabadell",
  "Sevilla",
  "Nueva York",
  "París",
  "Roma",
])
  console.log(name, JSON.stringify(cities.find((city) => city.includes(name))));
