/** Client of Radio Browser, a free community directory of radio stations: https://api.radio-browser.info/howto */

export interface Station {
  /** The same on every server of the directory, even after the station changes its address. */
  id: string;
  name: string;
  stream: string;
  homepage: string;
  /** Region and country, in Spanish where the browser knows the name. */
  place: string;
  /** Languages in Spanish, separated by commas. */
  language: string;
  /** Metres from Sabadell, when the directory knows where the station is. */
  distance: number | null;
}

/** The part of the directory's answer that is used. */
interface Entry {
  stationuuid: string;
  name: string;
  url_resolved: string;
  homepage: string;
  countrycode: string;
  state: string;
  language: string;
  languagecodes: string | null;
  codec: string;
  hls: 0 | 1;
  geo_distance: number | null;
}

/** [Spanish name, other names..., latitude, longitude] */
export type City = [...names: string[], lat: number, lon: number];

const TOWN = "Sabadell";
/** The middle of the map. */
const HOME = "geo_lat=41.5475&geo_long=2.107";
const NEARBY = 30_000;
/** Fewer stations than this around the town and the list takes in the whole country. */
const ENOUGH = 5;
const CITY_REACH = 25_000;
const MOST_RESULTS = 60;

const SERVER_LIST = "https://all.api.radio-browser.info/json/servers";
/** The examples given in the directory's own guide, for when even the list of servers is out of reach. */
const LAST_RESORT = ["de1.api.radio-browser.info", "fi1.api.radio-browser.info"];
const SERVER_TIMEOUT = 6000;

const CODEC_TYPES: Record<string, string> = {
  MP3: "audio/mpeg",
  AAC: "audio/aac",
  "AAC+": 'audio/mp4; codecs="mp4a.40.5"',
  OGG: 'audio/ogg; codecs="vorbis"',
};

async function fetchJson<T>(url: string, signal: AbortSignal | undefined): Promise<T> {
  const timeout = AbortSignal.timeout(SERVER_TIMEOUT);
  const response = await fetch(url, { signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
  if (!response.ok) throw new Error(`${url}: ${response.status}`);
  return (await response.json()) as T;
}

/** The one in use first. */
let servers: Promise<string[]> | null = null;

async function findServers(): Promise<string[]> {
  let names = LAST_RESORT;
  try {
    names = [...new Set((await fetchJson<{ name: string }[]>(SERVER_LIST, undefined)).map(({ name }) => name))];
  } catch {
    // The names in the guide may still answer.
  }
  // Everyone takes one at random, which spreads the load.
  return names
    .map((name) => ({ name, order: Math.random() }))
    .sort((a, b) => a.order - b.order)
    .map(({ name }) => name);
}

/** Asks one server after another until one answers. */
async function ask<T>(path: string, signal?: AbortSignal): Promise<T> {
  servers ??= findServers();
  const list = await servers;
  let failure: unknown;
  for (const name of [...list]) {
    try {
      return await fetchJson<T>(`https://${name}/json/${path}`, signal);
    } catch (cause) {
      signal?.throwIfAborted();
      failure = cause;
      list.push(...list.splice(list.indexOf(name), 1));
    }
  }
  servers = null;
  throw failure;
}

let probe: HTMLAudioElement | undefined;

function playable({ url_resolved, codec, hls }: Entry): boolean {
  if (!url_resolved.startsWith("https:")) return false;
  probe ??= new Audio();
  const type = hls ? "application/vnd.apple.mpegurl" : CODEC_TYPES[codec];
  return type !== undefined && probe.canPlayType(type) !== "";
}

const countryNames = new Intl.DisplayNames("es", { type: "region" });
const languageNames = new Intl.DisplayNames("es", { type: "language" });

function languages({ language, languagecodes }: Entry): string {
  if (!languagecodes) return language.replaceAll(",", ", ");
  const names = languagecodes.split(",").map((code) => {
    try {
      return languageNames.of(code.trim())!.toLowerCase();
    } catch {
      // Not a language code.
      return code;
    }
  });
  return [...new Set(names)].join(", ");
}

function toStation(entry: Entry): Station {
  // "Catalunya [Cataluña]" carries both names; the first is the local one.
  const region = entry.state.replace(/ \[.*/, "");
  const country = /^[A-Z]{2}$/.test(entry.countrycode) ? countryNames.of(entry.countrycode)! : "";
  return {
    id: entry.stationuuid,
    name: entry.name.trim(),
    stream: entry.url_resolved,
    homepage: /^https?:/.test(entry.homepage) ? entry.homepage : "",
    place: [region, country].filter(Boolean).join(", "),
    language: languages(entry),
    distance: entry.geo_distance,
  };
}

async function find(query: string, limit: number, signal?: AbortSignal): Promise<Station[]> {
  const path = `stations/search?${query}&is_https=true&hidebroken=true&order=clickcount&reverse=true&limit=${limit}`;
  return (await ask<Entry[]>(path, signal)).filter(playable).map(toStation);
}

/** Every station once: some are listed twice with the same stream. */
function distinct(stations: Station[]): Station[] {
  const seen = new Set<string>();
  return stations.filter(({ id, stream }) => {
    if (seen.has(id) || seen.has(stream)) return false;
    seen.add(id).add(stream);
    return true;
  });
}

let nearby: Promise<Station[]> | null = null;

/** Stations around the town, the closest first. Asked once per visit. */
export function findNearby(): Promise<Station[]> {
  if (!nearby) {
    nearby = searchNearby();
    nearby.catch(() => (nearby = null));
  }
  return nearby;
}

async function searchNearby(): Promise<Station[]> {
  const [own, around] = await Promise.all([
    // Those that carry the town's name are from here, wherever the directory places them.
    find(`countrycode=ES&name=${TOWN}`, 10),
    find(`${HOME}&geo_distance=${NEARBY}`, 200),
  ]);
  around.sort((a, b) => a.distance! - b.distance!);
  const stations = distinct([...own, ...around]);
  if (stations.length >= ENOUGH) return stations;
  return distinct([...stations, ...(await find("countrycode=ES&state=Catalunya", 100))]);
}

const plain = (text: string) =>
  text
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .trim();

let countries: Map<string, string> | undefined;

/** The code of a country by its name in Spanish, Catalan or English. */
function countryCode(name: string): string | undefined {
  if (!countries) {
    countries = new Map();
    const letters = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
    for (const locale of ["en", "ca", "es"]) {
      const names = new Intl.DisplayNames(locale, { type: "region", fallback: "none" });
      for (const first of letters)
        for (const second of letters) {
          const known = names.of(first + second);
          if (known) countries.set(plain(known), first + second);
        }
    }
  }
  return countries.get(name);
}

let cities: Promise<City[]> | null = null;

/** The directory has no field for the city, only coordinates, so its names come with the game. */
async function findCity(name: string): Promise<City | undefined> {
  cities ??= fetch("/world/cities.json").then((response) => response.json() as Promise<City[]>);
  try {
    // In order of population: the largest of that name.
    return (await cities).find((city) => city.some((part) => typeof part === "string" && plain(part) === name));
  } catch {
    cities = null;
    return undefined;
  }
}

/** By name, city, region or country, anywhere in the world. */
export async function findStations(text: string, signal: AbortSignal): Promise<Station[]> {
  const asked = plain(text);
  const query = encodeURIComponent(text.trim());
  const country = countryCode(asked);
  const city = country ? undefined : await findCity(asked);
  const [named, placed, inRegion] = await Promise.all([
    find(`name=${query}`, 100, signal),
    country
      ? find(`countrycode=${country}`, MOST_RESULTS, signal)
      : city
        ? find(`geo_lat=${city.at(-2)}&geo_long=${city.at(-1)}&geo_distance=${CITY_REACH}`, MOST_RESULTS, signal)
        : [],
    country ? [] : find(`state=${query}`, MOST_RESULTS, signal),
  ]);
  // Measured from the city asked for, not from Sabadell.
  if (city) for (const station of placed) station.distance = null;
  // "Roma" is not what a listener of Radio Romania is called: whole words come first, chance matches last.
  const words = ` ${asked} `;
  const whole = ({ name }: Station) => ` ${plain(name).replace(/[^\p{L}\p{N}]+/gu, " ")} `.includes(words);
  return distinct([
    ...named.filter(whole),
    ...placed,
    ...inRegion,
    ...named.filter((station) => !whole(station)),
  ]).slice(0, MOST_RESULTS);
}

/** The station as the directory knows it today, or undefined if it is gone. */
export async function refresh(id: string, signal: AbortSignal): Promise<Station | undefined> {
  const entries = await ask<Entry[]>(`stations/byuuid?uuids=${id}`, signal);
  return entries.filter(playable).map(toStation)[0];
}

/** Tells the directory that someone started listening, which is how it ranks the stations. */
export function countClick(id: string) {
  ask(`url/${id}`).catch(() => undefined);
}
