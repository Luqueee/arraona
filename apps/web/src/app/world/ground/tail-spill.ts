import { CAR, runtime } from "@arraona/shared";
import { Quaternion, Vector3, Vector4 } from "three";

/** Two soft lobes in the car's frame. Reject other decks of a bridge and airborne cars. */
export class TailSpill {
  readonly rear = { value: new Vector4(0, 0, 0, 0) };
  readonly axis = { value: new Vector3() };
  private readonly rotation = new Quaternion();

  update(night: number) {
    const { position, quaternion, headlights, highBeams, fogLights, brake } = runtime.car;
    const rear = this.rear.value;
    rear.w = night * ((headlights || highBeams || fogLights ? 0.055 : 0) + (brake > 0.02 ? 0.11 : 0));
    if (!rear.w) return;
    const axis = this.axis.value.set(0, 0, 1).applyQuaternion(this.rotation.fromArray(quaternion));
    const offset = CAR.length * 0.5 + 0.35;
    rear.x = position[0] + axis.x * offset;
    rear.y = position[1] + axis.y * offset;
    rear.z = position[2] + axis.z * offset;
    axis.y = CAR.width * 0.36;
  }
}
