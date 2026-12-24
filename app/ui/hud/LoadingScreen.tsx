import { onTrack } from "../../game/mode";
import { useGame } from "../../game/state";
import { Wordmark } from "../Wordmark";
import "../preferences";
import "../ui.css";

/** The page is a loom: the cloth rises over the bare warp as the city loads. */
export function LoadingScreen() {
  const progress = useGame((state) => state.progress);
  const label = useGame((state) => state.progressLabel);
  const error = useGame((state) => state.error);
  const percent = Math.round(Math.min(1, Math.max(0, progress)) * 100);

  return (
    <div className="ui loom" data-failed={error ? "" : undefined}>
      <div className="cloth" style={{ transform: `translateY(${100 - percent}%)` }} />
      <div className="loom-card">
        <h1>
          <Wordmark className="wordmark" />
        </h1>
        {error ? (
          <div role="alert">
            <p className="loom-error">No se ha podido cargar {onTrack ? "la pista" : "la ciudad"}.</p>
            <p className="loom-detail">{error}</p>
            <button type="button" className="button" autoFocus onClick={() => window.location.reload()}>
              Reintentar
            </button>
          </div>
        ) : (
          <div
            className="loom-status"
            role="progressbar"
            aria-label={onTrack ? "Cargando la pista" : "Cargando la ciudad"}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={percent}
            aria-valuetext={`${percent} %, ${label}`}
          >
            <span>{label || "Preparando el telar"}</span>
            <span className="loom-percent">{percent} %</span>
          </div>
        )}
        {!onTrack && (
          <a className="button" href="?pista">
            Entrar en pista libre
          </a>
        )}
      </div>
    </div>
  );
}
