import { DynamicDrawUsage, Euler, InstancedMesh, Matrix4, Quaternion, Vector3 } from "three";

import type { CarState } from "@arraona/shared";

// Wheel poses are composed synchronously and copied into instance buffers before the next car.
const at = new Vector3();
const stretch = new Vector3();
const matrix = new Matrix4();
const turn = new Quaternion();
const euler = new Euler(0, 0, 0, "YXZ");

/** Owns the wheel and caliper instances and updates their poses. */
export class Wheels {
  /** Prepare dynamic instances before their initial suspension pose is known. */
  constructor(
    readonly mesh: InstancedMesh,
    private readonly calipers: InstancedMesh[][],
    private readonly hubs: Vector3[],
    private readonly rearTyre: number,
  ) {
    for (const mesh of [this.mesh, ...this.calipers.flat()]) {
      mesh.instanceMatrix.setUsage(DynamicDrawUsage);
      // Its bounds are taken before the wheels are in place.
      mesh.frustumCulled = false;
    }
  }

  /** Show or hide all running gear. */
  set visible(visible: boolean) {
    this.mesh.visible = visible;
    for (const side of this.calipers) for (const mesh of side) mesh.visible = visible;
  }

  /** Apply suspension, steering and rolling poses. */
  update(state: CarState) {
    for (let i = 0; i < 4; i++) {
      const { drop, spin, steer } = state.wheels[i]!;
      const left = i % 2 === 0;
      const hub = this.hubs[i]!;
      at.set(hub.x, hub.y - drop, hub.z);
      stretch.set(1, 1, 1);
      matrix.compose(at, turn.setFromEuler(euler.set(0, steer, 0)), stretch);
      for (const mesh of this.calipers[left ? 0 : 1]!) mesh.setMatrixAt(i >> 1, matrix);
      if (i > 1) stretch.x = this.rearTyre;
      // The model faces -z, so rolling forward turns about -x. A left wheel is a right one turned half way round.
      const roll = spin % (Math.PI * 2);
      this.mesh.setMatrixAt(
        i,
        matrix.compose(
          at,
          turn.setFromEuler(euler.set(left ? roll : -roll, left ? steer + Math.PI : steer, 0)),
          stretch,
        ),
      );
    }
    this.mesh.instanceMatrix.needsUpdate = true;
    for (const side of this.calipers) for (const mesh of side) mesh.instanceMatrix.needsUpdate = true;
  }

  /** Release the instance buffers. */
  dispose() {
    for (const mesh of [this.mesh, ...this.calipers.flat()]) mesh.dispose();
  }
}
