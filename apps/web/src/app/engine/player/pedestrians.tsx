import { useFrame } from "@react-three/fiber";
import { Suspense } from "react";

import { useGame } from "@arraona/shared";
import { CharacterVisual } from "~/entities/actors";

import type { Crowd } from "./pedestrians/crowd";
import { updateView } from "./pedestrians/view";

export function Pedestrians({ crowd }: { crowd: Crowd }) {
  const chosen = useGame((game) => game.personId);
  useFrame(({ camera, scene }) => {
    updateView(crowd, camera, scene);
  }, 0.96);
  return crowd.people
    .filter((p) => p.id !== chosen)
    .map((p) => (
      <Suspense key={p.id} fallback={null}>
        <CharacterVisual state={p} person={p.id} pedestrian />
      </Suspense>
    ));
}
