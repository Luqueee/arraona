import { Canvas, useFrame } from "@react-three/fiber";
import { Suspense, useId, useRef } from "react";
import type { Group } from "three";
import { CharacterVisual } from "../game/character/CharacterVisual";
import { PEOPLE } from "../game/character/people";
import type { PersonState } from "../game/contracts";
import { useGame } from "../game/state";

const STANDING: PersonState = { position: [0, 0, 0], heading: 0, speed: 0, gait: "idle", visible: true };
/** Radians per second. */
const TURN = 0.45;
/** She starts a little to one side, facing the camera. */
const START = Math.PI + 0.45;
const metres = new Intl.NumberFormat("es", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function Turntable({ person }: { person: string }) {
  const table = useRef<Group>(null);
  useFrame((_, delta) => {
    if (!window.matchMedia("(prefers-reduced-motion: reduce)").matches)
      table.current!.rotation.y += TURN * Math.min(delta, 0.1);
  });
  return (
    <group ref={table} rotation-y={START}>
      <CharacterVisual state={STANDING} person={person} />
    </group>
  );
}

export function PersonScreen() {
  const personId = useGame((state) => state.personId);
  const chosen = PEOPLE.find(({ id }) => id === personId)!;
  const group = useId();

  return (
    <form className="people" onSubmit={(event) => event.preventDefault()}>
      <fieldset>
        <legend className="unseen">Personaje</legend>
        {PEOPLE.map(({ id, name, image, age, height }) => (
          <label key={id} className="person">
            <input
              type="radio"
              name={group}
              checked={id === personId}
              data-autofocus={id === personId || undefined}
              onChange={() => useGame.setState({ personId: id })}
            />
            <img src={image} alt="" width={400} height={500} loading="lazy" />
            <span className="person-name">
              <b>{name}</b>
              {age} años · {metres.format(height)} m
            </span>
          </label>
        ))}
      </fieldset>
      <figure className="person-stage">
        <Canvas
          camera={{ position: [0, 1.15, 3.9], fov: 32 }}
          dpr={[1, 2]}
          aria-hidden="true"
          onCreated={({ camera }) => camera.lookAt(0, 0.93, 0)}
        >
          <hemisphereLight args={["#dfe9f2", "#5b5148", 1.6]} />
          <directionalLight position={[2.5, 3.5, 3]} intensity={2.4} />
          <directionalLight position={[-3, 2.5, -2.5]} intensity={1.2} color="#bcd4ff" />
          <mesh rotation-x={-Math.PI / 2} position-y={-0.004}>
            <circleGeometry args={[0.62, 64]} />
            <meshStandardMaterial color="#2a4150" roughness={0.95} />
          </mesh>
          <Suspense fallback={null}>
            <Turntable key={personId} person={personId} />
          </Suspense>
        </Canvas>
        <figcaption>{chosen.description}</figcaption>
      </figure>
    </form>
  );
}
