import { lazy, Suspense, useEffect, useState } from "react";
import { onTrack } from "~/game/mode";
import { useCells } from "~/game/world/cells";
import { useGame } from "~/game/state";
import { closeMap, follow, openMap } from "~/game/world/stream";
import { Hud } from "~/ui/hud/Hud";
import { LoadingScreen } from "~/ui/hud/LoadingScreen";
import { MainMenu } from "~/ui/MainMenu";
import { Minimap } from "~/ui/map/Minimap";
import { Navigation } from "~/ui/map/Navigation";
import { PadLayer } from "~/ui/pad/PadLayer";
import { PauseMenu } from "~/ui/PauseMenu";
import { Radio } from "~/ui/hud/Radio";
import { Results } from "~/ui/hud/Results";
import { startEvent } from "~/ui/events";

const GameCanvas = lazy(() => import("~/game/GameCanvas"));

export default function Play() {
  const phase = useGame((s) => s.phase);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (onTrack) {
      useCells.setState({ known: ["0_0"] });
      useGame.setState({ progress: 0.1, progressLabel: "Pista libre" });
      setOpen(true);
      return;
    }
    const abort = new AbortController();
    openMap(abort.signal).then(
      () => {
        setOpen(true);
        useGame.setState({ progress: 0.1, progressLabel: "Calles" });
        // The game begins in the middle of the map; its cell can be built while the rest of the code arrives.
        follow(0, 0, 0, 0);
      },
      (cause: unknown) => {
        if (abort.signal.aborted) return;
        useGame.setState({ error: cause instanceof Error ? cause.message : String(cause) });
      },
    );
    return () => {
      abort.abort();
      closeMap();
    };
  }, []);

  if (!open)
    return (
      <>
        <LoadingScreen />
        <PadLayer />
      </>
    );
  return (
    <main className="fixed inset-0">
      <Suspense fallback={<LoadingScreen />}>
        <GameCanvas />
      </Suspense>
      {/* These hide themselves until needed; mounting early lets the map pre-render behind the menu. */}
      <Hud />
      {!onTrack && <Minimap />}
      {!onTrack && <Navigation />}
      <Radio />
      {!onTrack && <Results />}
      {phase === "loading" && <LoadingScreen />}
      {phase === "menu" && <MainMenu onPlay={() => useGame.setState({ phase: "playing" })} onStart={startEvent} />}
      {phase === "paused" && (
        <PauseMenu
          onResume={() => useGame.setState({ phase: "playing" })}
          onQuit={() => useGame.setState({ phase: "menu" })}
        />
      )}
      <PadLayer />
    </main>
  );
}
