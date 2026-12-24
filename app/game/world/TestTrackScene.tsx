import { useFrame, useLoader } from "@react-three/fiber";
import { useEffect, useMemo, useRef } from "react";
import { CanvasTexture, Group, RepeatWrapping, SRGBColorSpace, TextureLoader } from "three";
import { CELL } from "../contracts";
import { LANES, START_Z } from "../mode";
import { useGame } from "../state";
import { addCell, completeCell, removeCell } from "./cells";
import { nextTask, runSliced } from "./ground/slices";
import { placeProps, type CellProps } from "./props/placement";
import { PropsView } from "./props/view";
import { makeTestTrack } from "./testTrack";

// One sheet for all four lanes. The brake zone starts at 800 m, 110 m before the boundary.
function markings() {
  const canvas = document.createElement("canvas");
  canvas.width = 512;
  canvas.height = 4096;
  const pen = canvas.getContext("2d")!;
  pen.translate(208, 4016);
  pen.scale(5, 5);
  pen.textAlign = "center";
  pen.font = "bold 2px sans-serif";
  for (const { x, name } of LANES) {
    const length = x === 0 ? 800 : 300;
    pen.fillStyle = "#f4f3dc";
    pen.fillText(name.toUpperCase(), x, -6, 9);
    for (const side of [-1, 1]) {
      pen.fillRect(x + side * 5, -length, 0.22, length + 8);
      for (let d = 0; d < length; d += 4) {
        pen.fillStyle = d % 8 ? "#f4f3dc" : "#d94127";
        pen.fillRect(x + side * 5.3, -d - 4, side * 0.75, 4);
      }
    }
    for (const d of [3, length]) {
      for (let i = 0; i < 16; i++)
        for (let j = 0; j < 3; j++) {
          pen.fillStyle = (i + j) % 2 ? "#f4f3dc" : "#1c2226";
          pen.fillRect(x - 4.8 + i * 0.6, j * 0.6 - d, 0.6, 0.6);
        }
    }
    pen.fillStyle = "#ffc340";
    for (let d = 10; d < length; d += 10) pen.fillRect(x - 0.11, -d, 0.22, 4);
    for (let d = 50; d < length; d += 50) {
      pen.fillRect(x - 5, -d, 10, 0.22);
      pen.fillText(`${d} M`, x, -d + 2.6, 7);
    }
  }
  pen.fillStyle = "#ff6434";
  pen.fillText("FRENA", 0, -785, 8);
  for (let d = 801; d < 815; d += 2) pen.fillRect(-5, -d, 10, 0.8);
  const map = new CanvasTexture(canvas);
  map.colorSpace = SRGBColorSpace;
  map.anisotropy = 8;
  return map;
}

export function TestTrack() {
  const group = useMemo(() => new Group(), []);
  const view = useRef<PropsView | null>(null);
  const paint = useMemo(markings, []);
  const asphalt = useLoader(TextureLoader, "/textures/ground/asphalt_c.webp");
  asphalt.wrapS = asphalt.wrapT = RepeatWrapping;
  asphalt.repeat.set(125, 125);
  asphalt.colorSpace = SRGBColorSpace;
  asphalt.anisotropy = 8;

  useEffect(() => {
    const abort = new AbortController();
    const { signal } = abort;
    let copies: CellProps | undefined;
    async function open() {
      const { physics, world } = await makeTestTrack(signal);
      signal.throwIfAborted();
      addCell("0_0", { physics, heights: null, water: [], decks: [], traffic: null });
      useGame.setState({ progress: 0.5, progressLabel: "Objetos de pista" });
      const ready = await PropsView.load(group);
      if (signal.aborted) return ready.dispose();
      view.current = ready;
      copies = await runSliced(
        placeProps(world, () => 0, ready.models, 0, 0),
        nextTask,
        signal,
      );
      signal.throwIfAborted();
      ready.add("0_0", copies);
      completeCell("0_0");
      useGame.setState({ progress: 0.95, progressLabel: "Preparando la salida" });
    }
    void open().catch((cause: unknown) => {
      if (!signal.aborted) useGame.setState({ error: cause instanceof Error ? cause.message : String(cause) });
    });
    return () => {
      abort.abort();
      if (copies) view.current?.remove("0_0", copies);
      view.current?.dispose();
      view.current = null;
      removeCell("0_0");
      paint.dispose();
    };
  }, [group, paint]);
  useFrame(({ camera, clock }) => {
    const { timeOfDay, quality } = useGame.getState();
    view.current?.update(camera, clock.elapsedTime, timeOfDay, quality);
  }, 0.9);
  return (
    <>
      <primitive object={group} />
      <mesh rotation-x={-Math.PI / 2} receiveShadow>
        <planeGeometry args={[CELL, CELL]} />
        <meshStandardMaterial map={asphalt} roughness={0.92} />
      </mesh>
      <mesh rotation-x={-Math.PI / 2} position={[9.6, 0, START_Z - 393.6]} receiveShadow>
        <planeGeometry args={[102.4, 819.2]} />
        <meshStandardMaterial
          map={paint}
          transparent
          depthWrite={false}
          polygonOffset
          polygonOffsetFactor={-1}
          polygonOffsetUnits={-1}
        />
      </mesh>
    </>
  );
}
