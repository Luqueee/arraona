import { Euler, MathUtils, type Object3D, Quaternion, type Vector3 } from "three";

import { DIAL_SWEEP } from "../cabin";
import { CONTROLS } from "../materials";
import { type Piece, pieces } from "./geometry";

export interface Popup {
  control: number;
  pivot: Vector3;
  open: Quaternion;
}

export function addControls(source: Object3D, fixed: Piece[]) {
  const popups: Popup[] = [];
  CONTROLS.forEach((name, control) => {
    const node = source.getObjectByName(name);
    if (!node) return;
    const angles = node.userData.openAngles;
    if (angles) {
      const open = new Quaternion().setFromEuler(new Euler(...angles));
      popups.push({ control, pivot: node.position, open });
    }
    for (const piece of pieces([node])) fixed.push({ ...piece, control });
  });
  return popups;
}

export function dialSweeps({ userData: { dials } }: Object3D) {
  return [
    dials?.speedSweep ? MathUtils.degToRad(dials.speedSweep) : DIAL_SWEEP,
    dials?.rpmSweep ? MathUtils.degToRad(dials.rpmSweep) : DIAL_SWEEP,
    DIAL_SWEEP,
  ];
}
