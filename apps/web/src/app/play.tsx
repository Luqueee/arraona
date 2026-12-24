import { lazy } from "react";
import { Play } from "~/pages/play";

const GameCanvas = lazy(() => import("./engine/game-canvas"));

export default function PlayRoute() {
  return (
    <Play>
      <GameCanvas />
    </Play>
  );
}
