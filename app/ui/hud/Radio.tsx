import { type CSSProperties, type KeyboardEvent, useCallback, useEffect, useId, useRef, useState } from "react";
import { findNearby, findStations, type Station } from "../../game/radio/directory";
import { radio } from "../../game/radio/player";
import { toggleFavourite, useRadio } from "../../game/radio/store";
import { useGame } from "../../game/state";
import { inMenu } from "../../game/player/pad";
import { Dialog, usePointerRelease } from "../Dialog";
import { Prompt } from "../pad/PadGlyph";
import { usePadPress, writeWithPad } from "../pad/pad";
import "../ui.css";
import "./radio.css";

const NOTICE_TIME = 5000;
/** After the last letter typed. */
const TYPING_PAUSE = 350;
const SHORTEST_QUERY = 2;

const kilometres = new Intl.NumberFormat("es", { maximumFractionDigits: 0, style: "unit", unit: "kilometer" });

/** Name of the station for a moment whenever it changes, or what went wrong. */
function StationNotice({ hidden }: { hidden: boolean }) {
  const notice = useRadio((state) => state.notice);
  const [expired, setExpired] = useState(notice);

  useEffect(() => {
    const timer = setTimeout(() => setExpired(notice), NOTICE_TIME);
    return () => clearTimeout(timer);
  }, [notice]);

  return (
    <div className="ui hud" hidden={hidden}>
      <div className="radio-notice absolute bottom-[12.25rem] left-6 max-w-[22rem]" role="status">
        {notice && notice !== expired && (
          <p className="swatch">
            <b>{notice.title}</b>
            {notice.detail && <span>{notice.detail}</span>}
          </p>
        )}
      </div>
    </div>
  );
}

function FavouriteButton({ station }: { station: Station }) {
  const favourite = useRadio((state) => state.favourites.some(({ id }) => id === station.id));
  return (
    <button
      type="button"
      className="radio-star"
      aria-pressed={favourite}
      aria-label={`Favorita: ${station.name}`}
      title={favourite ? "Quitar de favoritas" : "Guardar en favoritas"}
      onClick={() => toggleFavourite(station)}
    >
      {favourite ? "★" : "☆"}
    </button>
  );
}

const STATUS = {
  idle: "",
  tuning: "Sintonizando…",
  playing: "En antena",
  blocked: "Pulsa una tecla o haz clic para oírla.",
};

/** The station on the dial and the controls of the set itself. */
function Receiver() {
  const { on, volume, station, status, title, notice } = useRadio();
  const failed = status === "failed" && notice;
  /** Why this station is on and not the one that was asked for. */
  const reason = on && !failed && notice && notice.detail !== station?.place ? notice.detail : "";
  return (
    <section className="radio-set" aria-label="Receptor">
      <div className="radio-now">
        <div role="status">
          <h3>{on ? (failed ? failed.title : (station?.name ?? "Buscando emisoras…")) : "Apagada"}</h3>
          {on &&
            (failed ? (
              <p>{failed.detail}</p>
            ) : (
              <p className="radio-title">{title || (status !== "failed" && STATUS[status])}</p>
            ))}
          {reason && <p>{reason}</p>}
          {station && (
            <p className="radio-about">
              {(!on || failed) && `${station.name} · `}
              {[station.place, station.language].filter(Boolean).join(" · ")}
            </p>
          )}
          {station?.homepage && (
            <a href={station.homepage} target="_blank" rel="noreferrer">
              Web de la emisora
            </a>
          )}
        </div>
        {station && <FavouriteButton station={station} />}
      </div>
      <div className="radio-controls">
        <label className="switch">
          Encendida
          <input
            type="checkbox"
            role="switch"
            data-autofocus
            checked={on}
            onChange={(event) => radio.switch(event.target.checked)}
          />
        </label>
        <button type="button" className="button" onClick={() => void radio.step(-1)}>
          Anterior
        </button>
        <button type="button" className="button" onClick={() => void radio.step(1)}>
          Siguiente <Prompt keys="N" />
        </button>
      </div>
      <label className="radio-volume">
        Volumen
        <input
          type="range"
          min={0}
          max={1}
          step={0.05}
          value={volume}
          style={{ "--fill": `${volume * 100}%` } as CSSProperties}
          onChange={(event) => radio.setVolume(event.target.valueAsNumber)}
        />
      </label>
    </section>
  );
}

function StationList({ stations, label }: { stations: Station[]; label: string }) {
  const tuned = useRadio((state) => (state.on ? state.station?.id : undefined));

  const onKeyDown = (event: KeyboardEvent<HTMLUListElement>) => {
    const step = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
    if (step === 0) return;
    const buttons = [...event.currentTarget.querySelectorAll<HTMLElement>(".radio-station")];
    const at = buttons.findIndex((button) => button.parentElement!.contains(document.activeElement));
    buttons[at + step]?.focus();
    event.preventDefault();
  };

  return (
    <ul className="radio-list" aria-label={label} onKeyDown={onKeyDown}>
      {stations.map((station) => (
        <li key={station.id}>
          <button
            type="button"
            className="radio-station"
            aria-current={station.id === tuned || undefined}
            onClick={() => radio.tune(station, stations)}
          >
            <b>{station.name}</b>
            <span>
              {[
                station.distance !== null && kilometres.format(station.distance / 1000),
                station.place,
                station.language,
              ]
                .filter(Boolean)
                .join(" · ")}
            </span>
          </button>
          <FavouriteButton station={station} />
        </li>
      ))}
    </ul>
  );
}

/** What came of asking the directory. */
type Found = Station[] | "waiting" | "failed";

function RadioPanel({ onClose }: { onClose: () => void }) {
  const favourites = useRadio((state) => state.favourites);
  const [tab, setTab] = useState<"near" | "favourites">("near");
  const [nearby, setNearby] = useState<Found>("waiting");
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<Found>("waiting");
  const [attempt, setAttempt] = useState(0);
  const search = useRef<HTMLInputElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const tabs = useId();
  usePointerRelease();
  usePadPress((button) => {
    if (button === "square") onClose();
    else if (button === "triangle") writeWithPad(search.current!);
    else return false;
    return true;
  });

  const asked = query.trim();
  const searching = asked.length >= SHORTEST_QUERY;

  useEffect(() => {
    let current = true;
    setNearby("waiting");
    findNearby().then(
      (stations) => current && setNearby(stations),
      () => current && setNearby("failed"),
    );
    return () => {
      current = false;
    };
  }, [attempt]);

  useEffect(() => {
    if (!searching) return;
    const abort = new AbortController();
    setResults("waiting");
    const timer = setTimeout(() => {
      findStations(asked, abort.signal).then(setResults, () => {
        if (!abort.signal.aborted) setResults("failed");
      });
    }, TYPING_PAUSE);
    return () => {
      clearTimeout(timer);
      abort.abort();
    };
  }, [asked, searching, attempt]);

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.target === search.current || event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.key === "/") search.current!.select();
    else if (event.code === "KeyL" && !event.repeat) onClose();
    else if (event.code === "KeyN" && !event.repeat) void radio.step(1);
    else return;
    event.preventDefault();
  };

  const onSearchKeyDown = (event: KeyboardEvent) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Escape" && query !== "") setQuery("");
    else if (event.key === "ArrowDown" || event.key === "Enter")
      body.current!.querySelector<HTMLElement>(".radio-station")?.focus();
    else return;
    event.preventDefault();
  };

  const found = searching ? results : tab === "near" ? nearby : favourites;
  const empty = searching
    ? `Ninguna emisora para «${asked}».`
    : tab === "near"
      ? "No hay emisoras cerca."
      : "Aún no hay ninguna. Guarda una con la estrella.";

  return (
    <Dialog label="Radio" className="ui radio swatch" onClose={onClose} onKeyDown={onKeyDown}>
      <header className="sheet-head">
        <h2>Radio</h2>
        <button type="button" className="button" onClick={onClose}>
          Cerrar <Prompt keys="L" pad="circle" />
        </button>
      </header>
      <Receiver />
      <div className="radio-search relative" role="search">
        <input
          ref={search}
          type="text"
          aria-label="Buscar emisoras de todo el mundo"
          placeholder="Emisora, ciudad o país"
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
          enterKeyHint="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={onSearchKeyDown}
        />
        <Prompt keys="/" pad="triangle" />
      </div>
      {!searching && (
        <div className="segments" role="radiogroup" aria-label="Lista" data-tabs>
          <label>
            <input type="radio" name={tabs} checked={tab === "near"} onChange={() => setTab("near")} />
            <span>Cerca de Sabadell</span>
          </label>
          <label>
            <input type="radio" name={tabs} checked={tab === "favourites"} onChange={() => setTab("favourites")} />
            <span>Favoritas</span>
          </label>
        </div>
      )}
      <div className="radio-body" ref={body}>
        {found === "waiting" ? (
          <p className="note" role="status">
            Buscando…
          </p>
        ) : found === "failed" ? (
          <div role="status">
            <p className="note">
              {navigator.onLine ? "El directorio de emisoras no responde." : "Sin conexión a internet."}
            </p>
            <button type="button" className="button" onClick={() => setAttempt(attempt + 1)}>
              Reintentar
            </button>
          </div>
        ) : found.length === 0 ? (
          <p className="note" role="status">
            {empty}
          </p>
        ) : (
          <StationList
            // A new list starts at the top.
            key={searching ? asked : tab}
            stations={found}
            label={searching ? "Resultados" : tab === "near" ? "Cerca de Sabadell" : "Favoritas"}
          />
        )}
      </div>
      <p className="attribution">
        Suena en el coche, directamente desde cada emisora. Directorio:{" "}
        <a href="https://www.radio-browser.info/" target="_blank" rel="noreferrer">
          Radio Browser
        </a>
        , de dominio público.
      </p>
    </Dialog>
  );
}

export function Radio() {
  const playing = useGame((state) => state.phase === "playing");
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!playing) {
      setOpen(false);
      return;
    }
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.code !== "KeyL" || event.repeat || event.ctrlKey || event.metaKey || event.altKey) return;
      event.preventDefault();
      setOpen(true);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [playing]);

  const close = useCallback(() => setOpen(false), []);
  usePadPress((button) => {
    if (button !== "square" || inMenu()) return false;
    setOpen(true);
    return true;
  });

  return (
    <>
      <StationNotice hidden={!playing || open} />
      {open && playing && <RadioPanel onClose={close} />}
    </>
  );
}
