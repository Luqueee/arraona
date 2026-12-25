import { type Camera, type Group, MathUtils } from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";

import { createBits, disposeBits } from "@arraona/engine";
import { type CellId, type Quality, onTrack, runtime } from "@arraona/shared";
import { PIECES, type StreetView, worldClock } from "@arraona/simulation";
import * as World from "~/shared/world";

import { urbanNight } from "../../engine/env/night";
import { hideCell, setStreetView, showCell } from "../../engine/stage";
import { trafficSignals } from "../../engine/traffic/traffic";
import { plateSheet } from "../../signs/plate-art";
import { GroundLighting } from "../ground/lighting";
import { PropField } from "./field";
import { LooseCopies } from "./loose";
import {
  createBillboardMaterials,
  createFurnitureMaterials,
  createGlassMaterial,
  createTreeMaterials,
  type PropUniforms,
} from "./materials";
import { createPlateMaterials } from "./plates";
import { updateLamps } from "./signals";
import { FURNITURE_LAYERS, TREE_LAYERS, loadSurfaces } from "./textures";
import { lightTrees } from "./tree-lighting";
import { defineProps, GLASS } from "./view/definitions";
import { axis, collect, crossedCards, matrix, spin, upright } from "./view/geometry";

/** Each time the drone climbs this much, metres, trees keep their detail for as much again. */
const FULL_LIFT = 130;
const DISTANCE_SCALE: Record<Quality, number> = { low: 0.6, medium: 0.8, high: 1, ultra: 1.25 };

/** Something hidden is this many times as tall, which puts its middle out of everybody's reach. The factor is exact. */
const HIDDEN = 2 ** 20;
const HIDDEN_HEIGHT = 1e4;
const WHITE = [1, 1, 1] as const;

/** Every tree and piece of street furniture of the loaded cells. */
export class PropsView implements StreetView {
  readonly lighting = new GroundLighting();
  private readonly signals = new Map<CellId, World.Instances>();
  private readonly cells = new Map<CellId, World.CellProps>();
  /** The panes of the shelters of each cell, which break by themselves. */
  private readonly panes = new Map<CellId, World.Instances>();

  private constructor(
    private readonly field: PropField,
    private readonly loose: LooseCopies,
    private readonly uniforms: PropUniforms,
    readonly models: World.PropModels,
    readonly dispose: () => void,
  ) {}

  static async load(parent: Group): Promise<PropsView> {
    const loader = new GLTFLoader();
    const [trees, furniture, broken, treeSurfaces, cardSurfaces, itemSurfaces, sheet] = await Promise.all([
      loader.loadAsync(World.TREES_URL),
      loader.loadAsync(World.FURNITURE_URL),
      loader.loadAsync(World.PIECES_URL),
      loadSurfaces("trees", TREE_LAYERS),
      loadSurfaces("billboards", 1),
      loadSurfaces("furniture", FURNITURE_LAYERS),
      plateSheet(),
    ]);
    const uniforms: PropUniforms = { uTime: { value: 0 }, uNight: { value: 0 } };
    const field = new PropField(parent);
    // Keep the WebGPU node graphs out of the default WebGL bundle.
    const gpuMaterials = runtime.webgpu
      ? (await import("./materials/webgpu")).createWebGPUPropMaterials(
          treeSurfaces,
          cardSurfaces,
          itemSurfaces,
          uniforms,
        )
      : null;
    const treeMaterials = gpuMaterials?.tree ?? createTreeMaterials(treeSurfaces, uniforms);
    const cardMaterials = gpuMaterials?.cards ?? createBillboardMaterials(cardSurfaces, uniforms);
    const itemMaterials = gpuMaterials?.furniture ?? createFurnitureMaterials(itemSurfaces, uniforms);
    // Plate instances need their own vertex and cut-out node graph on WebGPU.
    const plateMaterials = runtime.webgpu
      ? (await import("./materials/plates-webgpu")).createWebGPUPlateMaterials(sheet, uniforms)
      : createPlateMaterials(sheet, uniforms);
    // Keep the WebGPU-only node material out of the default WebGL bundle.
    const glass = runtime.webgpu
      ? (await import("./materials/glass-webgpu")).createWebGPUGlassMaterial()
      : createGlassMaterial();
    const cards = crossedCards();
    const pieces = collect(broken.scene);
    const meshes = new Map([...collect(trees.scene), ...collect(furniture.scene), ...pieces]);
    const movable = defineProps({
      field,
      meshes,
      pieces,
      cards,
      treeMaterials,
      cardMaterials,
      itemMaterials,
      plateMaterials,
      glass,
    });

    const bits = createBits(World.groundHeight);
    parent.add(bits.mesh);
    const models = World.describeModels(trees.parser.json, furniture.parser.json);
    const view = new PropsView(field, new LooseCopies(field, movable, PIECES), uniforms, models, () => {
      setStreetView(null);
      parent.remove(bits.mesh);
      disposeBits(bits);
      field.dispose();
      sheet.texture.dispose();
      for (const { lit, depth } of [treeMaterials, cardMaterials, itemMaterials, plateMaterials]) {
        lit.dispose();
        depth.dispose();
      }
      glass.dispose();
      for (const set of [treeSurfaces, cardSurfaces, itemSurfaces]) {
        set.color.dispose();
        set.normal.dispose();
      }
    });
    setStreetView(view);
    return view;
  }

  add(id: CellId, props: World.CellProps) {
    for (const [name, instances] of props) this.field.add(name, instances);
    const shelters = props.get("bus_shelter");
    if (shelters) {
      const panes = { ...shelters, height: shelters.height.slice() };
      this.panes.set(id, panes);
      this.field.add(GLASS, panes);
    }
    const signals = props.get("signal");
    if (signals) this.signals.set(id, signals);
    this.cells.set(id, props);
    this.lighting.changed.add(id);
    showCell(id);
  }

  remove(id: CellId, props: World.CellProps) {
    for (const [name, instances] of props) this.field.remove(name, instances);
    const panes = this.panes.get(id);
    if (panes) this.field.remove(GLASS, panes);
    this.panes.delete(id);
    this.signals.delete(id);
    this.cells.delete(id);
    hideCell(id);
  }

  hide(cell: CellId, prop: number, hidden: boolean) {
    this.lighting.setDark(cell, prop, hidden);
    const props = this.cells.get(cell);
    if (!props) return;
    for (const [name, instances] of props) this.conceal(name, instances, prop, hidden);
  }

  hidePanes(cell: CellId, prop: number, hidden: boolean) {
    const panes = this.panes.get(cell);
    if (panes) this.conceal(GLASS, panes, prop, hidden);
  }

  private conceal(name: string, { props, height }: World.Instances, prop: number, hidden: boolean) {
    const i = props.indexOf(prop);
    if (i < 0 || height[i]! > HIDDEN_HEIGHT === hidden) return;
    height[i] = hidden ? height[i]! * HIDDEN : height[i]! / HIDDEN;
    this.field.invalidate(name, "visibility");
  }

  setDark(cell: CellId, prop: number, dark: boolean) {
    this.lighting.setDark(cell, prop, dark);
    const props = this.cells.get(cell);
    if (!props) return;
    for (const [name, instances] of props) {
      const i = instances.props.indexOf(prop);
      // On trees it is the phase of their swaying.
      if (i < 0 || name === "cards" || name.startsWith("tree:")) continue;
      instances.state[i * 2] = dark ? -1 : 0;
      this.field.invalidate(name, "visibility");
      if (name === "bus_shelter") this.field.invalidate(GLASS, "visibility");
    }
  }

  lean(cell: CellId, prop: number, dx: number, dz: number, angle: number) {
    const props = this.cells.get(cell);
    if (!props) return;
    for (const [name, { matrices, props: own }] of props) {
      const i = own.indexOf(prop);
      if (i < 0) continue;
      const at = i * 16;
      const x = matrices[at + 12]!;
      const y = matrices[at + 13]!;
      const z = matrices[at + 14]!;
      upright(matrices, i);
      matrix
        .premultiply(spin.makeRotationAxis(axis.set(dz, 0, -dx), angle))
        .setPosition(x, y, z)
        .toArray(matrices, at);
      this.field.invalidate(name, "instances");
      if (name === "bus_shelter") this.field.invalidate(GLASS, "instances");
    }
  }

  showWhole(slot: number, cell: CellId, prop: number, heading: number) {
    this.loose.clear(slot);
    const props = this.cells.get(cell);
    if (!props) return;
    let layer = 0;
    for (const [name, instances] of props) {
      const i = instances.props.indexOf(prop);
      if (i < 0) continue;
      const height = instances.height[i]!;
      const radius = instances.radius[i]! + (height > HIDDEN_HEIGHT ? height / HIDDEN : height) / 2;
      upright(instances.matrices, i);
      matrix.premultiply(spin.makeRotationY(-heading));
      this.loose.show(slot, layer++, name, matrix, instances.state[i * 2 + 1]!, instances.tints, i * 3, radius);
    }
  }

  showPiece(slot: number, model: string, cell: CellId, prop: number, size: number) {
    this.loose.clear(slot);
    matrix.makeScale(size, size === 1 ? 1 : Math.min(1.5, size * 5), size);
    let variant = 0;
    let tints: ArrayLike<number> = WHITE;
    let at = 0;
    for (const { props, state, tints: own } of this.cells.get(cell)?.values() ?? []) {
      const i = props.indexOf(prop);
      if (i < 0) continue;
      variant = state[i * 2 + 1]!;
      tints = own;
      at = i * 3;
      break;
    }
    this.loose.show(slot, 0, `piece:${model}`, matrix, variant, tints, at, 3);
  }

  move(slot: number, x: number, y: number, z: number, qx: number, qy: number, qz: number, qw: number) {
    this.loose.move(slot, x, y, z, qx, qy, qz, qw);
  }

  clear(slot: number) {
    this.loose.clear(slot);
  }

  /** Trees of a cell that is not loaded, as cards at any distance that matters. */
  addCards(trees: World.Instances) {
    this.field.add("cards", trees);
  }

  removeCards(trees: World.Instances) {
    this.field.remove("cards", trees);
  }

  /** Sorts the copies in view by level of detail. Call it once the camera has moved for good. */
  update(camera: Camera, time: number, timeOfDay: number, quality: Quality) {
    this.uniforms.uTime.value = time;
    this.uniforms.uNight.value = onTrack
      ? 1 - MathUtils.smoothstep(timeOfDay, 6.75, 7.25) * (1 - MathUtils.smoothstep(timeOfDay, 19.75, 20.25))
      : urbanNight(timeOfDay);
    if (this.signals.size && updateLamps(this.signals, trafficSignals(), worldClock())) {
      this.field.invalidate("signal", "visibility");
    }
    camera.updateMatrixWorld();
    // From the air every tree is far away and shows its top, which cards are poor at.
    const lift = runtime.mode === "fly" ? 1 + Math.max(0, runtime.drone.height) / FULL_LIFT : 1;
    if (this.lighting.changed.size) lightTrees(this.lighting, this.cells, this.field);
    this.field.update(camera, DISTANCE_SCALE[quality], lift);
  }
}
