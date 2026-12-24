import { type CSSProperties, type ReactNode, useId } from "react";
import { useNav, voice as guideVoice } from "~/shared/navigation";
import { type GameState, type Quality, useGame } from "@arraona/shared";
import { formatClock } from "~/entities/event";
import { Prompt } from "~/features/game-controls";
import { HANDLINGS, QUALITIES, TRANSMISSIONS } from "./preferences";

interface OptionCopy {
  name: string;
  detail: ReactNode;
}

const TRANSMISSION_COPY: Record<GameState["transmission"], OptionCopy> = {
  auto: { name: "Automático", detail: "El coche elige la marcha." },
  manual: {
    name: "Manual",
    detail: (
      <>
        Subes con <Prompt keys="X" pad="r1" /> y bajas con <Prompt keys="Q" pad="l1" />.
      </>
    ),
  },
};

const HANDLING_COPY: Record<GameState["handling"], OptionCopy> = {
  real: { name: "Realista", detail: "Solo las ayudas que llevaba el coche; el derrape lo sujetas tú." },
  easy: { name: "Fácil", detail: "El juego te ayuda a sujetar los derrapes." },
};

const QUALITY_COPY: Record<Quality, OptionCopy> = {
  low: { name: "Baja", detail: "La más fluida: imagen menos nítida y sombras solo cerca." },
  medium: { name: "Media", detail: "Más nítida, con más árboles a lo lejos y sombra en los rincones." },
  high: { name: "Alta", detail: "Bordes suavizados y sombras más finas que llegan más lejos." },
  ultra: { name: "Ultra", detail: "La más nítida, con todo visible desde más lejos. Pide una gráfica potente." },
};

/** 24:00 is the same instant as 00:00, so the slider stops one step earlier. */
const LAST_HOUR = 23.75;

function dayPart(hours: number): string {
  if (hours < 6 || hours >= 24) return "madrugada";
  if (hours < 8) return "amanecer";
  if (hours < 12) return "mañana";
  if (hours < 14) return "mediodía";
  if (hours < 18) return "tarde";
  if (hours < 20.5) return "atardecer";
  return "noche";
}

function Choice<T extends string>({
  legend,
  options,
  copy,
  value,
  onChange,
}: {
  legend: string;
  options: readonly T[];
  copy: Record<T, OptionCopy>;
  value: T;
  onChange: (value: T) => void;
}) {
  const name = useId();
  return (
    <fieldset className="field">
      <legend>{legend}</legend>
      <div className="segments">
        {options.map((option) => (
          <label key={option}>
            <input
              type="radio"
              name={name}
              value={option}
              checked={value === option}
              onChange={() => onChange(option)}
            />
            <span>{copy[option].name}</span>
          </label>
        ))}
      </div>
      <p className="note">{copy[value].detail}</p>
    </fieldset>
  );
}

function QualityLevels({ value }: { value: Quality }) {
  const automatic = useGame((state) => state.automaticQuality);
  const recommended = useGame((state) => state.recommendedQuality);
  const name = useId();
  return (
    <fieldset className="field">
      <legend>Calidad gráfica</legend>
      <label className="flex items-center gap-2">
        <input
          type="checkbox"
          checked={automatic}
          onChange={(event) =>
            useGame.setState({
              automaticQuality: event.target.checked,
              quality: event.target.checked ? recommended : value,
            })
          }
        />
        Automática · recomendada: {QUALITY_COPY[recommended].name}
      </label>
      <div className="levels">
        {QUALITIES.map((quality) => (
          <label key={quality}>
            <input
              type="radio"
              name={name}
              value={quality}
              checked={value === quality}
              aria-describedby={`${name}${quality}`}
              onChange={() => useGame.setState({ quality, automaticQuality: false })}
            />
            <b>{QUALITY_COPY[quality].name}</b>
            <span id={`${name}${quality}`}>{QUALITY_COPY[quality].detail}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

export function Settings() {
  const quality = useGame((state) => state.quality);
  const transmission = useGame((state) => state.transmission);
  const handling = useGame((state) => state.handling);
  const timeOfDay = useGame((state) => state.timeOfDay);
  const volume = useGame((state) => state.volume);
  const showFps = useGame((state) => state.showFps);
  const vibration = useGame((state) => state.vibration);
  const voice = useNav((state) => state.voice);
  const voiceVolume = Math.round(useNav((state) => state.volume) * 100);
  const id = useId();
  const time = `${formatClock(timeOfDay)}, ${dayPart(timeOfDay)}`;
  const percent = Math.round(volume * 100);

  return (
    <form className="settings" onSubmit={(event) => event.preventDefault()}>
      <QualityLevels value={quality} />

      <div className="field">
        <label className="switch">
          <span>Mostrar FPS y red</span>
          <input
            type="checkbox"
            role="switch"
            checked={showFps}
            aria-describedby={`${id}fps`}
            onChange={(event) => useGame.setState({ showFps: event.currentTarget.checked })}
          />
        </label>
        <p className="note" id={`${id}fps`}>
          Muestra los tiempos de fotograma y, en la ciudad, el ping, el tráfico y el rendimiento del servidor.
        </p>
      </div>

      <Choice
        legend="Conducción"
        options={HANDLINGS}
        copy={HANDLING_COPY}
        value={handling}
        onChange={(value) => useGame.setState({ handling: value })}
      />
      <Choice
        legend="Cambio de marchas"
        options={TRANSMISSIONS}
        copy={TRANSMISSION_COPY}
        value={transmission}
        onChange={(value) => useGame.setState({ transmission: value })}
      />
      <div className="field">
        <label className="switch">
          <span>Vibración del mando</span>
          <input
            type="checkbox"
            role="switch"
            checked={vibration}
            onChange={(event) => useGame.setState({ vibration: event.currentTarget.checked })}
          />
        </label>
      </div>

      <div className="field">
        <div className="field-head">
          <label htmlFor={`${id}time`}>Hora del día</label>
          <output htmlFor={`${id}time`}>{time}</output>
        </div>
        <input
          id={`${id}time`}
          className="sky"
          type="range"
          min={0}
          max={LAST_HOUR}
          step={0.25}
          value={Math.min(LAST_HOUR, timeOfDay)}
          aria-valuetext={time}
          onChange={(event) => useGame.setState({ timeOfDay: event.currentTarget.valueAsNumber })}
        />
      </div>

      <div className="field">
        <div className="field-head">
          <label htmlFor={`${id}volume`}>Volumen</label>
          <output htmlFor={`${id}volume`}>{percent === 0 ? "En silencio" : `${percent} %`}</output>
        </div>
        <input
          id={`${id}volume`}
          type="range"
          min={0}
          max={100}
          step={5}
          value={percent}
          aria-valuetext={`${percent} %`}
          style={{ "--fill": `${percent}%` } as CSSProperties}
          onChange={(event) => useGame.setState({ volume: event.currentTarget.valueAsNumber / 100 })}
        />
      </div>

      <div className="field">
        <label className="switch">
          <span>Voz de la ruta</span>
          <input
            type="checkbox"
            role="switch"
            checked={voice}
            aria-describedby={`${id}voice`}
            onChange={(event) => useNav.setState({ voice: event.currentTarget.checked })}
          />
        </label>
        <p className="note" id={`${id}voice`}>
          {guideVoice.speaks
            ? "Te dice por dónde girar cuando sigues una ruta."
            : "Este navegador no tiene voz en español: suena un aviso y el cartel dice por dónde girar."}
        </p>
      </div>
      {voice && (
        <div className="field">
          <div className="field-head">
            <label htmlFor={`${id}voiceVolume`}>Volumen de la voz</label>
            <output htmlFor={`${id}voiceVolume`}>{voiceVolume} %</output>
          </div>
          <input
            id={`${id}voiceVolume`}
            type="range"
            min={10}
            max={100}
            step={5}
            value={voiceVolume}
            aria-valuetext={`${voiceVolume} %`}
            style={{ "--fill": `${((voiceVolume - 10) / 90) * 100}%` } as CSSProperties}
            onChange={(event) => useNav.setState({ volume: event.currentTarget.valueAsNumber / 100 })}
          />
        </div>
      )}
    </form>
  );
}
