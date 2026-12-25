import {
  type Camera,
  CircleGeometry,
  type Group,
  InstancedMesh,
  type IUniform,
  type Material,
  Matrix4,
  PlaneGeometry,
  Vector3,
} from "three";
import { MeshBasicNodeMaterial } from "three/webgpu";
import { configureSprayNodeMaterial, outletNodeMaterial } from "./passeig-jets-webgpu";

// ICGC orthophoto, cell 0_0: northern edge and direction of the walkable fountain.
const EAST = 0.068;
const SOUTH = Math.sqrt(1 - EAST * EAST);
const COLUMNS = 24;
const COUNT = 3 * COLUMNS;

/** A single local fixture, not a water surface or a source of collision particles. */
export class PasseigJets {
  private readonly plates = new InstancedMesh(
    new CircleGeometry(0.16, 20).rotateX(-Math.PI / 2),
    outletNodeMaterial(),
    COUNT,
  );
  private readonly water: InstancedMesh<PlaneGeometry, Material>;

  constructor(
    parent: Group,
    time: IUniform<number>,
    height: (x: number, z: number) => number,
    night: IUniform<number>,
  ) {
    const spray = new PlaneGeometry(1, 1, 1, 4).translate(0, 0.5, 0);
    const material = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false, fog: false });
    this.water = new InstancedMesh(spray, material, COUNT);
    configureSprayNodeMaterial(material, this.water.instanceMatrix, time, night);
    const matrix = new Matrix4();
    for (let i = 0; i < COUNT; i++) {
      const along = (Math.floor(i / 3) + 0.5) * (28 / COLUMNS);
      const across = ((i % 3) - 1) * 0.8;
      const x = 162.15 + along * EAST + across * SOUTH;
      const z = 38.85 + along * SOUTH - across * EAST;
      const y = height(x, z) + 0.006;
      this.plates.setMatrixAt(i, matrix.makeTranslation(x, y, z));
      matrix.makeScale(across === 0 ? 1.15 : 0.55, across === 0 ? 1 : 2.5, 1);
      this.water.setMatrixAt(i, matrix.setPosition(x, y, z));
    }
    this.water.computeBoundingSphere();
    parent.add(this.plates, this.water);
  }

  update(camera: Camera, hour: number) {
    // Three frustum-culls both batches; the shared clock needs no per-jet updates.
    const near =
      eye.setFromMatrixPosition(camera.matrixWorld).distanceToSquared(this.water.boundingSphere!.center) < 120 ** 2;
    this.plates.visible = near;
    this.water.visible = near && ((hour >= 10 && hour < 14) || (hour >= 17 && hour < 22));
  }

  dispose() {
    for (const mesh of [this.plates, this.water]) {
      mesh.removeFromParent();
      mesh.geometry.dispose();
      mesh.material.dispose();
      mesh.dispose();
    }
  }
}

const eye = new Vector3();
