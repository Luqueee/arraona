import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useMemo, useState } from "react";
import { BufferAttribute, BufferGeometry, type Camera, Group, type Scene, type WebGLRenderer } from "three";
import { type CellId, cellCentre, runtime, useGame, whereabouts } from "@arraona/shared";
import * as World from "~/shared/world";
import type { Chunked } from "@arraona/engine";
import { ChunkMesh, type ChunkOptions } from "./chunk-mesh";
import { type BuildingsView, loadBuildingsView } from "./buildings/view";
import { ClosuresView } from "./closures/view";
import { type GroundView, loadGroundView } from "./ground/view";
import { fingerprintMesh, loadGraphicsAux, matchingHierarchy } from "./ground/graphics-aux";
import { createPlaqueMaterial } from "./materials/plaques";
import { FarView } from "./far/view";
import { PropsView } from "./props/view";
import { PasseigJets } from "./passeig-jets";
import { createWaterMaterial } from "./materials/water";
import { Uploader } from "./upload";
import { compileOffscreen } from "./render-output";

/** Per frame while driving: too little to be felt, and still a whole cell in about a second. */
const UPLOAD = { milliseconds: 2, bytes: 3 << 20 };
/** Behind the loading screen nobody counts frames. */
const UPLOAD_LOADING = { milliseconds: 24, bytes: 64 << 20 };
/** Seconds between looks at which cells are needed. */
const LOOK = 0.2;

interface Shown {
  group: Group;
  props: World.CellProps;
  cancel: (() => void)[];
}

/** The loaded cells on the screen. Materials, textures and shaders are made once and shared by all of them. */
class CityStage implements World.Stage {
  private readonly uploader: Uploader;
  private readonly cellMaterials = new Map<string, ChunkOptions>();
  private readonly shown = new Map<CellId, Shown>();
  private readonly closures: ClosuresView;
  private jets?: PasseigJets;
  private sinceLook = Infinity;
  private readonly time = { value: 0 };
  /** Drawn after the ground one sees through it, and before the railings in front of it. */
  private readonly water: ChunkOptions = { material: createWaterMaterial(this.time), order: 1.5 };

  private constructor(
    private readonly parent: Group,
    gl: WebGLRenderer,
    private readonly ground: GroundView,
    private readonly buildings: BuildingsView,
    private readonly props: PropsView,
    private readonly far: FarView | null,
    /** The names of the streets, which nobody can read from farther. */
    private readonly plaques: ChunkOptions,
  ) {
    this.uploader = new Uploader(gl);
    this.closures = new ClosuresView(parent);
  }

  static async open(
    parent: Group,
    gl: WebGLRenderer,
    scene: Scene,
    camera: Camera,
    signal: AbortSignal,
  ): Promise<CityStage> {
    const [ground, buildings, props] = await Promise.all([
      loadGroundView(gl, signal),
      loadBuildingsView(gl, signal),
      PropsView.load(parent),
    ]);
    // Without the photograph the city simply ends in the haze.
    const far = await FarView.load(gl, parent, ground.options.apron, ground.photo, props, buildings.night).catch(
      (cause: unknown) => {
        console.error(cause);
        return null;
      },
    );
    const plaques = { material: await createPlaqueMaterial(), drawn: 90 };
    const city = new CityStage(parent, gl, ground, buildings, props, far, plaques);
    if (signal.aborted) {
      city.dispose();
      signal.throwIfAborted();
    }
    if (!("isWebGPURenderer" in gl)) await city.compile(gl, scene, camera);
    return city;
  }

  /** Every material of the ground and the buildings, so that no cell brings a new shader with it. */
  private async compile(gl: WebGLRenderer, scene: Scene, camera: Camera) {
    const triangle = new BufferGeometry();
    for (const [name, size] of [
      ["position", 3],
      ["normal", 3],
      ["uv", 2],
    ] as const) {
      triangle.setAttribute(name, new BufferAttribute(new Float32Array(3 * size), size));
    }
    const nothing = { ranges: new Uint32Array(2), boxes: new Float32Array(6) };
    const samples = new Group();
    for (const options of [
      ...Object.values(this.ground.options),
      ...Object.values(this.buildings.options),
      ...(this.far ? [this.far.options] : []),
      this.water,
      this.plaques,
    ]) {
      samples.add(new ChunkMesh(triangle, nothing, options));
    }
    await compileOffscreen(gl, scene, camera, samples);
    for (const mesh of samples.children) (mesh as ChunkMesh).dispose();
  }

  arrive(id: CellId, { ground, buildings, props, water, plaques, lights }: World.Visuals) {
    const map = this.props.lighting.arrive(id, lights);
    advance(0.75, "Árboles y mobiliario");
    const { x, z } = cellCentre(id);
    const group = new Group();
    group.position.set(x, 0, z);
    group.updateMatrixWorld();
    // Appears once it is whole.
    group.visible = false;
    this.parent.add(group);
    const shown: Shown = { group, props, cancel: [] };
    this.shown.set(id, shown);
    const auxiliaryController = new AbortController();
    const auxiliary = new URLSearchParams(location.search).has("graphics-aux")
      ? loadGraphicsAux(id, auxiliaryController.signal)
      : null;
    if (auxiliary) shown.cancel.push(() => auxiliaryController.abort());
    let left = 1;
    const finish = () => {
      if (--left > 0) return;
      this.props.add(id, props);
      if (id === "0_0") this.jets = new PasseigJets(group, this.time, World.groundHeight, this.buildings.night);
      group.visible = true;
      this.far?.setDetailed(id, true);
      World.completeCell(id);
      advance(0.9, "Preparando la ciudad");
    };
    const add = (chunked: Chunked | null, options: ChunkOptions, kind?: "facade" | "solid" | "detail" | "rail") => {
      if (!chunked) return;
      left++;
      shown.cancel.push(
        this.uploader.add(chunked, (geometry) => {
          const mesh = new ChunkMesh(geometry, chunked, options);
          if (runtime.webgpu) mesh.userData.streetLight = map;
          if (auxiliary && kind) {
            const fingerprints = fingerprintMesh(chunked);
            if (fingerprints) {
              const boxes = chunked.boxes;
              void Promise.all([auxiliary, fingerprints])
                .then(([file, hashes]) => {
                  if (this.shown.get(id) !== shown || !file) return;
                  const nodes = matchingHierarchy(file.meshes[kind], hashes, boxes);
                  if (nodes) mesh.setHierarchy(nodes);
                })
                .catch(() => {});
            }
          }
          group.add(mesh);
          mesh.updateMatrixWorld(true);
          finish();
        }),
      );
    };
    // GLSL patches own their sampler. Node materials bind the current mesh's
    // light texture and can share a compiled graph across equally sized tiles.
    const optionsFor = (name: string, create: () => ChunkOptions) => {
      if (!runtime.webgpu) {
        const options = create();
        shown.cancel.push(() => options.material.dispose());
        return options;
      }
      const key = `${name}:${map.image.width}`;
      let options = this.cellMaterials.get(key);
      if (!options) {
        options = create();
        this.cellMaterials.set(key, options);
      }
      return options;
    };
    for (const [layer, chunked] of ground) {
      add(
        chunked,
        optionsFor(layer, () => this.ground.forCell(layer, map, this.buildings.night)),
      );
    }
    if (buildings.facade) {
      add(
        buildings.facade,
        optionsFor("facade", () => this.buildings.facadeForCell(map)),
        "facade",
      );
    }
    for (const kind of ["solid", "detail", "rail"] as const) add(buildings[kind], this.buildings.options[kind], kind);
    add(water, this.water);
    add(plaques, this.plaques);
    finish();
  }

  setFar(far: World.Far) {
    this.far?.show(far, this.uploader);
  }

  leave(id: CellId) {
    const shown = this.shown.get(id);
    if (!shown) return;
    this.shown.delete(id);
    if (id === "0_0") {
      this.jets?.dispose();
      this.jets = undefined;
    }
    this.props.lighting.leave(id);
    for (const cancel of shown.cancel) cancel();
    for (const mesh of shown.group.children) (mesh as ChunkMesh).dispose();
    this.parent.remove(shown.group);
    this.far?.setDetailed(id, false);
    if (World.cells.complete.has(id)) this.props.remove(id, shown.props);
  }

  /** Before anything is drawn: which cells are needed, and a part of what has come for them. */
  frame(delta: number) {
    this.sinceLook += delta;
    if (this.sinceLook > LOOK) {
      this.sinceLook = 0;
      followPlayer();
    }
    const { milliseconds, bytes } = useGame.getState().phase === "loading" ? UPLOAD_LOADING : UPLOAD;
    this.uploader.run(milliseconds, bytes);
  }

  /** After the camera has moved for good. */
  view(camera: Camera, time: number) {
    const { timeOfDay, quality } = useGame.getState();
    this.time.value = time;
    this.buildings.update(timeOfDay, quality);
    this.ground.spill.update(this.buildings.night.value);
    this.props.update(camera, time, timeOfDay, quality);
    this.closures.update(camera, time, timeOfDay);
    this.jets?.update(camera, timeOfDay);
  }

  dispose() {
    for (const id of [...this.shown.keys()]) this.leave(id);
    for (const { material } of this.cellMaterials.values()) material.dispose();
    this.cellMaterials.clear();
    this.ground.dispose();
    this.buildings.dispose();
    this.props.lighting.dispose();
    this.props.dispose();
    this.closures.dispose();
    this.far?.dispose();
    this.water.material.dispose();
    this.plaques.material.dispose();
  }
}

/** Moves the bar of the loading screen on. */
function advance(progress: number, progressLabel: string) {
  const game = useGame.getState();
  if (game.phase === "loading" && progress > game.progress) useGame.setState({ progress, progressLabel });
}

function followPlayer() {
  const { mode, car, person, drone } = runtime;
  if (mode === "fly") {
    World.follow(drone.position[0], drone.position[2], drone.velocity[0], drone.velocity[2]);
    return;
  }
  if (mode === "foot") {
    const [x, , z] = person.position;
    World.follow(x, z, -Math.sin(person.heading) * person.speed, -Math.cos(person.heading) * person.speed);
    return;
  }
  const [x, , z] = car.position;
  const [qx, qy, qz, qw] = car.quaternion;
  // The car points along its -Z.
  World.follow(x, z, -2 * (qx * qz + qw * qy) * car.speed, -(1 - 2 * (qx * qx + qy * qy)) * car.speed);
}

/** Whether everything around the player is on the screen. */
export function isSettled(): boolean {
  const [x, , z] = whereabouts();
  return (
    World.cells.complete.size > 0 &&
    [...World.cells.loaded.keys()].every((id) => World.cells.complete.has(id) || World.distanceTo(id, x, z) > 0)
  );
}

/** The streamed city: ground, buildings, trees and street furniture of the cells around the player. */
export function City() {
  const gl = useThree((s) => s.gl);
  const scene = useThree((s) => s.scene);
  const camera = useThree((s) => s.camera);
  const group = useMemo(() => new Group(), []);
  const [city, setCity] = useState<CityStage | null>(null);

  useEffect(() => {
    const abort = new AbortController();
    const { signal } = abort;
    let opened: CityStage | undefined;
    let close: (() => void) | undefined;
    const fail = (message: string) => {
      // Later on the player waits at the edge while it is tried again.
      if (useGame.getState().phase === "loading") useGame.setState({ error: message });
    };
    CityStage.open(group, gl, scene, camera, signal).then(
      (made) => {
        opened = made;
        if (signal.aborted) return made.dispose();
        close = World.setStage(made);
        setCity(made);
      },
      (cause: unknown) => {
        if (!signal.aborted) fail(cause instanceof Error ? cause.message : String(cause));
      },
    );
    const silence = World.onFailure(fail);
    const ignore = World.cells.subscribe({ arrive: () => advance(0.5, "Edificios"), leave() {} });
    return () => {
      abort.abort();
      silence();
      ignore();
      close?.();
      if (close) opened?.dispose();
      setCity(null);
    };
  }, [group, gl, scene, camera]);

  // After Gameplay has moved the player and before anything reads the scene.
  useFrame((_, delta) => city?.frame(delta), -0.5);
  // Once every camera has had its say.
  useFrame((state) => city?.view(state.camera, state.clock.elapsedTime), 0.9);
  return <primitive object={group} />;
}
