import {
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  CylinderGeometry,
  DoubleSide,
  Group,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  Quaternion,
  RepeatWrapping,
  SphereGeometry,
  SRGBColorSpace,
  Vector3,
} from "three";
import type { Checkpoint, DrivingEvent, EventRun } from "@arraona/shared";
import { STOP_RADIUS } from "@arraona/simulation";

/**
 * Gates dressed like a street for the festa major: a stitched cloth band and paper lanterns hung between two poles,
 * with a running stitch across the road below. Delivery stops add the same stitch in a ring on the ground.
 */
const POLE_HEIGHT = 4.5;
const RISE = 1;
const BAND_HEIGHT = 0.62;
const BAND_STEPS = 28;
const LANTERNS = 13;
const STITCHES = 48;
const STITCH_LENGTH = 0.62;
/** Metres of cloth per repeat of the pattern. */
const PATTERN = 2.4;

const CHALK = "#eef1ec";
const MADDER = "#c2281f";
const INK = "#15232d";

/** Lantern radiance after exposure. Bright enough to bloom by day without washing out at night. */
const LANTERN_LIGHT = 5;
const FAREWELL = 0.9;

function cloth(ground: string, thread: string, finish: boolean): CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 512;
  canvas.height = 128;
  const pen = canvas.getContext("2d");
  if (!pen) throw new Error("2D canvas unavailable");
  pen.fillStyle = ground;
  pen.fillRect(0, 0, 512, 128);
  pen.strokeStyle = pen.fillStyle = thread;
  pen.lineWidth = 7;
  pen.setLineDash([40, 24]);
  for (const y of [15, 113]) {
    pen.beginPath();
    pen.moveTo(12, y);
    pen.lineTo(524, y);
    pen.stroke();
  }
  for (let x = 0; x < 512; x += finish ? 64 : 128) {
    pen.beginPath();
    if (finish) {
      // Herringbone for the finish.
      pen.moveTo(x, 34);
      pen.lineTo(x + 32, 34);
      pen.lineTo(x + 64, 94);
      pen.lineTo(x + 32, 94);
    } else {
      pen.moveTo(x + 64, 34);
      pen.lineTo(x + 100, 64);
      pen.lineTo(x + 64, 94);
      pen.lineTo(x + 28, 64);
    }
    pen.fill();
  }
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.wrapS = RepeatWrapping;
  texture.anisotropy = 8;
  return texture;
}

interface Shared {
  pole: BufferGeometry;
  lantern: BufferGeometry;
  stitch: BufferGeometry;
  poleMaterial: MeshStandardMaterial;
  stitchMaterial: MeshStandardMaterial;
  bands: { gate: MeshStandardMaterial; finish: MeshStandardMaterial };
}

class Gate {
  readonly group = new Group();
  /** Checkpoint this gate stands on, or -1 when it is stored away. */
  index = -1;
  /** Seconds left before a passed gate is taken down. */
  farewell = 0;
  private readonly band: Mesh<BufferGeometry, MeshStandardMaterial>;
  private readonly poles: InstancedMesh;
  private readonly lanterns: InstancedMesh<BufferGeometry, MeshBasicMaterial>;
  private readonly stitches: InstancedMesh;

  constructor(private readonly shared: Shared) {
    const geometry = new BufferGeometry();
    geometry.setAttribute("position", new BufferAttribute(new Float32Array((BAND_STEPS + 1) * 6), 3));
    geometry.setAttribute("uv", new BufferAttribute(new Float32Array((BAND_STEPS + 1) * 4), 2));
    const indices: number[] = [];
    for (let i = 0; i < BAND_STEPS; i++) indices.push(2 * i, 2 * i + 1, 2 * i + 2, 2 * i + 2, 2 * i + 1, 2 * i + 3);
    geometry.setIndex(indices);
    this.band = new Mesh(geometry, shared.bands.gate);
    this.poles = new InstancedMesh(shared.pole, shared.poleMaterial, 2);
    this.lanterns = new InstancedMesh(shared.lantern, new MeshBasicMaterial(), LANTERNS);
    this.stitches = new InstancedMesh(shared.stitch, shared.stitchMaterial, STITCHES);
    this.band.castShadow = this.poles.castShadow = this.lanterns.castShadow = true;
    this.stitches.receiveShadow = true;
    this.group.add(this.band, this.poles, this.lanterns, this.stitches);
    this.group.visible = false;
  }

  dispose() {
    this.band.geometry.dispose();
    this.lanterns.material.dispose();
    for (const mesh of [this.poles, this.lanterns, this.stitches]) mesh.dispose();
  }

  place(
    index: number,
    spot: Checkpoint,
    ring: boolean,
    finish: boolean,
    groundHeight: (x: number, z: number) => number,
  ) {
    this.index = index;
    this.farewell = 0;
    this.group.visible = true;
    const half = spot.width / 2 + 0.4;
    const cos = Math.cos(spot.heading);
    const sin = Math.sin(spot.heading);
    const leftFoot = groundHeight(spot.x - cos * half, spot.z + sin * half);
    const rightFoot = groundHeight(spot.x + cos * half, spot.z - sin * half);
    /** Height of the rope, u from -1 at the left pole to 1 at the right one. */
    const rope = (u: number) => leftFoot + ((rightFoot - leftFoot) * (u + 1)) / 2 + POLE_HEIGHT + RISE * (1 - u * u);

    const position = this.band.geometry.getAttribute("position") as BufferAttribute;
    const uv = this.band.geometry.getAttribute("uv") as BufferAttribute;
    for (let i = 0; i <= BAND_STEPS; i++) {
      const u = (i / BAND_STEPS) * 2 - 1;
      const x = spot.x + cos * half * u;
      const z = spot.z - sin * half * u;
      position.setXYZ(2 * i, x, rope(u), z);
      position.setXYZ(2 * i + 1, x, rope(u) - BAND_HEIGHT, z);
      uv.setXY(2 * i, (u * half) / PATTERN, 1);
      uv.setXY(2 * i + 1, (u * half) / PATTERN, 0);
    }
    position.needsUpdate = uv.needsUpdate = true;
    this.band.geometry.computeVertexNormals();
    this.band.geometry.computeBoundingSphere();
    this.band.material = finish ? this.shared.bands.finish : this.shared.bands.gate;

    turn.setFromAxisAngle(UP, spot.heading);
    size.set(1, 1, 1);
    for (const side of [0, 1]) {
      const u = side * 2 - 1;
      at.set(spot.x + cos * half * u, side ? rightFoot : leftFoot, spot.z - sin * half * u);
      this.poles.setMatrixAt(side, matrix.compose(at, turn, size));
    }
    for (let i = 0; i < LANTERNS; i++) {
      const u = (((i + 0.5) / LANTERNS) * 2 - 1) * 0.94;
      // Every other lantern hangs lower and is bigger.
      const large = i % 2 === 0;
      size.setScalar(large ? 1.2 : 0.85);
      at.set(spot.x + cos * half * u, rope(u) - BAND_HEIGHT - (large ? 0.36 : 0.2), spot.z - sin * half * u);
      this.lanterns.setMatrixAt(i, matrix.compose(at, turn, size));
    }

    size.set(1, 1, 1);
    const across = Math.min(STITCHES, Math.floor(spot.width / (STITCH_LENGTH * 1.6)));
    this.stitches.count = ring ? STITCHES : across;
    for (let i = 0; i < this.stitches.count; i++) {
      if (ring) {
        const angle = (i / STITCHES) * 2 * Math.PI;
        at.set(spot.x + Math.cos(angle) * STOP_RADIUS, 0, spot.z - Math.sin(angle) * STOP_RADIUS);
        turn.setFromAxisAngle(UP, angle + Math.PI / 2);
      } else {
        const u = ((i + 0.5) / across - 0.5) * spot.width;
        at.set(spot.x + cos * u, 0, spot.z - sin * u);
      }
      at.y = groundHeight(at.x, at.z) + 0.008;
      this.stitches.setMatrixAt(i, matrix.compose(at, turn, size));
    }
    for (const mesh of [this.poles, this.lanterns, this.stitches]) {
      mesh.instanceMatrix.needsUpdate = true;
      mesh.computeBoundingSphere();
    }
  }

  store() {
    this.index = -1;
    this.group.visible = false;
  }

  light(radiance: number) {
    this.lanterns.material.color.setRGB(radiance, radiance * 0.52, radiance * 0.16);
  }
}

const UP = new Vector3(0, 1, 0);
const at = new Vector3();
const size = new Vector3();
const turn = new Quaternion();
const matrix = new Matrix4();

/** Shows the next gate lit, the one after it dimmed, and takes each down shortly after it is passed. */
export class EventMarkers {
  readonly group = new Group();
  private readonly gates: Gate[];
  private readonly shared: Shared;
  private event: DrivingEvent | null = null;

  constructor(private readonly groundHeight: (x: number, z: number) => number) {
    const band = (ground: string, thread: string, finish: boolean) => {
      const map = cloth(ground, thread, finish);
      // A little light through the cloth keeps it readable against the sun.
      return new MeshStandardMaterial({
        map,
        emissiveMap: map,
        emissive: "#ffffff",
        emissiveIntensity: 0.35,
        roughness: 0.9,
        side: DoubleSide,
      });
    };
    this.shared = {
      pole: new CylinderGeometry(0.045, 0.06, POLE_HEIGHT + 0.15, 12).translate(0, (POLE_HEIGHT + 0.15) / 2, 0),
      lantern: new SphereGeometry(0.2, 16, 10).scale(1, 0.86, 1),
      stitch: new BoxGeometry(STITCH_LENGTH, 0.012, 0.13),
      poleMaterial: new MeshStandardMaterial({ color: CHALK, roughness: 0.55 }),
      stitchMaterial: new MeshStandardMaterial({ color: CHALK, roughness: 0.8 }),
      bands: { gate: band(MADDER, CHALK, false), finish: band(CHALK, INK, true) },
    };
    this.gates = Array.from({ length: 3 }, () => new Gate(this.shared));
    for (const gate of this.gates) this.group.add(gate.group);
  }

  dispose() {
    for (const gate of this.gates) gate.dispose();
    const { pole, lantern, stitch, poleMaterial, stitchMaterial, bands } = this.shared;
    for (const geometry of [pole, lantern, stitch]) geometry.dispose();
    for (const material of [bands.gate, bands.finish]) {
      material.map?.dispose();
      material.dispose();
    }
    poleMaterial.dispose();
    stitchMaterial.dispose();
  }

  setEvent(event: DrivingEvent | null) {
    this.event = event;
    for (const gate of this.gates) gate.store();
  }

  update(dt: number, run: EventRun, finished: boolean, exposure: number) {
    const { event, gates } = this;
    if (!event) return;
    const total = event.checkpoints.length;
    const lastLap = run.lap >= event.laps;
    const first = finished ? -1 : run.next;
    // On circuits the gate after the last one opens the next lap.
    const wrapped = run.next + 1 < total ? run.next + 1 : event.kind === "circuit" && !lastLap ? 0 : -1;
    const second = finished || event.kind === "delivery" ? -1 : wrapped;
    this.raise(event, first, lastLap);
    this.raise(event, second, lastLap);
    const full = LANTERN_LIGHT / exposure;
    this.shared.bands.gate.emissiveIntensity = this.shared.bands.finish.emissiveIntensity = 0.12 / exposure;
    for (const gate of gates) {
      if (gate.index < 0) continue;
      // Far away each lantern is a pixel or two: burning brighter there lets the bloom carry it.
      if (gate.index === first) gate.light(full * (1 + Math.min(4, run.distance / 40)));
      else if (gate.index === second) gate.light(full * 0.16);
      else if (gate.farewell === 0) gate.farewell = FAREWELL;
      if (gate.farewell === 0) continue;
      // A last flare says "passed", seen from the corner of the eye.
      gate.light(full * 2.2 * (gate.farewell / FAREWELL));
      gate.farewell = Math.max(0, gate.farewell - dt);
      if (gate.farewell === 0) gate.store();
    }
  }

  /** Puts a gate on a checkpoint unless one already stands there. */
  private raise(event: DrivingEvent, index: number, lastLap: boolean) {
    if (index < 0) return;
    let free: Gate | null = null;
    for (const gate of this.gates) {
      if (gate.index === index && gate.farewell === 0) return;
      if (gate.index < 0 || (gate.farewell > 0 && !free)) free = gate;
    }
    const finish = index === event.checkpoints.length - 1 && (lastLap || event.kind !== "circuit");
    free?.place(index, event.checkpoints[index]!, event.kind === "delivery", finish, this.groundHeight);
  }
}
