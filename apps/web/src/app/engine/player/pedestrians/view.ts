import { Frustum, Matrix4, Vector3 } from "three";
import type { Camera, Scene } from "three";
import { SunLight } from "three/addons/lights/SunLight.js";

import type { Crowd } from "./crowd";
import type { Passer } from "./movement";

const view = new Frustum();
const projection = new Matrix4();
const centre = new Vector3();
const slopes = new Float64Array(view.planes.length);

// The shadow of an offscreen person can enter the view. Clip a swept sphere along the light ray.
function inView(p: Passer) {
  centre.fromArray(p.position).y += 0.8;
  const radius = p.tumble ? 3 : 1.8;
  let enter = 0,
    exit = Infinity;
  for (let i = 0; i < view.planes.length; i++) {
    const d = view.planes[i]!.distanceToPoint(centre) + radius;
    const slope = slopes[i]!;
    if (slope > 0) exit = Math.min(exit, d / slope);
    else if (slope < 0) enter = Math.max(enter, d / slope);
    else if (d < 0) return false;
    if (enter > exit) return false;
  }
  return true;
}

/** Update visual culling, including shadows cast into the camera view. */
export function updateView(crowd: Crowd, camera: Camera, scene: Scene) {
  const sun = scene.children.find((o) => o instanceof SunLight && o.castShadow);
  if (sun) {
    projection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    view.setFromProjectionMatrix(projection, camera.coordinateSystem, camera.reversedDepth);
    for (let i = 0; i < view.planes.length; i++) slopes[i] = view.planes[i]!.normal.dot(sun.position);
  }
  for (const p of crowd.people) p.culled = p.visible && !!sun && !inView(p);
}
