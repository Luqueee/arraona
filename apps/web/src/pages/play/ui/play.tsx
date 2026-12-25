import { type ReactNode, Suspense, useEffect, useState } from "react";
import { onTrack, useGame } from "@arraona/shared";
import { useCells, closeMap, follow, openMap } from "~/shared/world";

import { Hud, LoadingScreen, Radio } from "~/widgets/hud";
import { MainMenu, PauseMenu, Results } from "~/widgets/menu";
import { Minimap, Navigation } from "~/widgets/navigation";
import { PadLayer } from "~/features/game-controls";
import { startEvent } from "~/entities/event";
import { useUpdateNotice } from "./update-notice";

function useWorldReady() {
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

  return open;
}

export default function Play({ children }: { children: ReactNode }) {
  const phase = useGame((s) => s.phase);
  const open = useWorldReady();
  const notice = useUpdateNotice(phase === "playing");
  if (!open)
    return (
      <>
        <LoadingScreen />
        <PadLayer />
      </>
    );
  return (
    <main className="fixed inset-0">
      <Suspense fallback={<LoadingScreen />}>{children}</Suspense>
      {/* These hide themselves until needed; mounting early lets the map pre-render behind the menu. */}
      <Hud />
      {(phase === "playing" || phase === "menu") && notice}
      {!onTrack && <Minimap />}
      {!onTrack && <Navigation />}
      <Radio />
      {!onTrack && <Results />}
      {phase === "loading" && <LoadingScreen />}
      {phase === "menu" && <MainMenu onPlay={() => useGame.setState({ phase: "playing" })} onStart={startEvent} />}
      {phase === "paused" && (
        <PauseMenu
          notice={notice}
          onResume={() => useGame.setState({ phase: "playing", quickGarage: false })}
          onQuit={() => useGame.setState({ phase: "menu" })}
        />
      )}
      <PadLayer />
    </main>
  );
}
