import { onTrack } from "../game/mode";
import { ATTRIBUTION } from "./Credits";
import { COMMON_SHEETS, Menu } from "./Menu";
import { Trials } from "./Trials";
import { Wordmark } from "./Wordmark";
import "./ui.css";

interface MainMenuProps {
  onPlay: () => void;
  onStart: (eventId: string) => void;
}

export function MainMenu({ onPlay, onStart }: MainMenuProps) {
  return (
    <div className="ui bolt">
      <h1>
        <Wordmark className="wordmark" />
      </h1>
      <p className="tagline">
        {onTrack ? "Pista libre · Esc para cambiar de zona." : "Conduce por Sabadell, calle a calle."}
      </p>
      <nav aria-label="Menú principal">
        <Menu
          items={[
            { label: "Conducir", run: onPlay },
            ...(onTrack
              ? [{ label: "Volver a Sabadell", run: () => location.assign(location.pathname) }]
              : [
                  { label: "Pista libre", run: () => location.assign("?pista") },
                  { label: "Pruebas", sheet: <Trials onStart={onStart} />, layout: "wide" as const },
                ]),
            ...COMMON_SHEETS,
          ]}
        />
      </nav>
      <p className="attribution">{ATTRIBUTION}</p>
    </div>
  );
}
