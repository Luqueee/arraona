import {
  type BufferGeometry,
  BoxGeometry,
  CatmullRomCurve3,
  Group,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  type Object3D,
  TubeGeometry,
  Vector3,
} from "three";

interface Cockpit {
  eye: [number, number, number];
  pitch: number;
  accent: number;
  /** Rear edge of the bonnet in model space: distance ahead of the origin and deck height. */
  cowl: [number, number];
  /** Exterior lens in model space when the supplied marker intersects the hood. */
  bonnet?: [number, number, number];
  /** Pitch of the model's nose relative to the fitted dashboard, in radians. */
  rake: number;
  open?: boolean;
  narrow?: number;
  replaceControls?: boolean;
}

// The race-car conversions share a dashboard but differ in wheel position and roof clearance.
export const cockpits: Partial<Record<string, Cockpit>> = {
  "bmw-m4-modified": {
    eye: [-0.37, 1.105, 0.49],
    pitch: -0.135,
    accent: 0x5279a7,
    cowl: [0.82, 1.04],
    rake: 0.19,
    bonnet: [0, 1.24, -0.98],
  },
  "bmw-m8-competition": {
    eye: [-0.37, 1.105, 0.49],
    pitch: -0.135,
    accent: 0xa5abb2,
    cowl: [0.8, 1.04],
    rake: 0.19,
    bonnet: [0, 1.24, -0.96],
  },
  "ferrari-599xx": { eye: [-0.37, 1.065, 0.51], pitch: -0.13, accent: 0xc52c24, cowl: [0.62, 0.96], rake: 0.235 },
  "ferrari-daytona-sp3": {
    eye: [-0.37, 1.035, 0.43],
    pitch: -0.12,
    accent: 0xb5392c,
    open: true,
    cowl: [1.32, 0.83],
    bonnet: [0, 0.95, -1.32],
    rake: 0.305,
  },
  "honda-nsx": {
    eye: [-0.37, 1.035, 0.24],
    pitch: -0.12,
    accent: 0x8e2228,
    cowl: [1.06, 0.8],
    rake: 0.24,
    bonnet: [0, 0.94, -1.07],
  },
  "lamborghini-gallardo-lp560": {
    eye: [-0.37, 1.02, 0.36],
    pitch: -0.13,
    accent: 0xdc951b,
    replaceControls: true,
    cowl: [1.48, 0.79],
    rake: 0.365,
    bonnet: [0, 0.865, -1.42],
  },
  "mazda-787b": {
    eye: [-0.24, 0.91, -0.12],
    pitch: -0.105,
    accent: 0xdd6827,
    narrow: 0.65,
    cowl: [1.24, 0.64],
    rake: 0.37,
  },
  "mercedes-amg-gt3": { eye: [-0.37, 1.075, 0.5], pitch: -0.13, accent: 0x65a39d, cowl: [0.7, 0.87], rake: 0.18 },
  "nissan-skyline-r34": {
    eye: [-0.37, 1.06, 0.5],
    pitch: -0.13,
    accent: 0x667ca7,
    cowl: [0.96, 0.93],
    rake: 0.275,
    bonnet: [0, 1.1, -0.96],
  },
};

/** Put the nose first, before damage tracking records the triangles. From the seat
 * the lining replaces the shell's pillars and window surrounds, not the bonnet. */
export function bonnetRange(body: BufferGeometry, cockpit: Cockpit) {
  const [depth] = cockpit.cowl;
  const halfWidth = cockpit.narrow ? 0.82 * cockpit.narrow : Infinity;
  const index = body.index!.array;
  const position = body.getAttribute("position");
  let end = 0;
  for (let i = 0; i < index.length; i += 3) {
    const a = index[i]!,
      b = index[i + 1]!,
      c = index[i + 2]!;
    // A height cut slices through the crown of the BMW bonnets. Keep the whole
    // nose, including recessed vents and trim, up to the base of the windscreen.
    if (Math.max(position.getZ(a), position.getZ(b), position.getZ(c)) > -depth) continue;
    if (Math.min(position.getY(a), position.getY(b), position.getY(c)) > cockpit.cowl[1] + 0.08) continue;
    // The prototype's outboard wheel pods sit outside its narrow canopy.
    if (
      cockpit.narrow &&
      Math.max(Math.abs(position.getX(a)), Math.abs(position.getX(b)), Math.abs(position.getX(c))) > halfWidth
    )
      continue;
    if (end !== i) {
      index[i] = index[end]!;
      index[i + 1] = index[end + 1]!;
      index[i + 2] = index[end + 2]!;
      index[end] = a;
      index[end + 1] = b;
      index[end + 2] = c;
    }
    end += 3;
  }
  return end;
}

// Both the lining and the original nose meet at the base of the windscreen.
const COWL_AHEAD = 0.73;
const COWL_RISE = 0.105;

export interface BonnetPose {
  position: Vector3;
  rake: number;
}

/** Rotate the original hood around its rear edge and seat that edge on the
 * donor dash. The exterior cameras keep the unmodified model transform. */
export function bonnetPose(cockpit: Cockpit, wheelZ: number, wheelY: number): BonnetPose {
  const {
    cowl: [depth, height],
    rake,
  } = cockpit;
  const sin = Math.sin(rake);
  const cos = Math.cos(rake);
  const position = new Vector3(
    0,
    wheelY + COWL_RISE - (height * cos + depth * sin),
    wheelZ - COWL_AHEAD - (height * sin - depth * cos),
  );
  return { position, rake };
}

/** Bridge the dashboard to the underside of the actual bonnet, behind its vents. */
export function cabinTrim(cockpit: Cockpit, wheelZ: number, wheelY: number) {
  const material = new MeshStandardMaterial({ color: 0x232429, roughness: 0.72 });
  material.name = "cowl";
  const trim = new Group();
  const rear = wheelZ - 0.42;
  const front = wheelZ - COWL_AHEAD - 0.24;
  const base = wheelY + 0.04;
  const rise = wheelY + COWL_RISE - 0.045 - base;
  const length = rear - front;
  const panel = new BoxGeometry(1.64 * (cockpit.narrow ?? 1), 0.35, length);
  panel.applyMatrix4(new Matrix4().makeShear(0, 0, 0, 0, 0, -rise / length));
  panel.translate(0, base + rise / 2 - 0.175, (rear + front) / 2);
  trim.add(new Mesh(panel, material));
  if (cockpit.open) {
    const frame = windscreenFrame(material);
    frame.position.set(0, wheelY - 0.755, wheelZ - 0.005);
    trim.add(frame);
  }
  trim.updateMatrixWorld();
  return trim;
}

/** Build the frame around the donor cabin windscreen. */
function windscreenFrame(material: MeshStandardMaterial) {
  const arch = new CatmullRomCurve3([
    new Vector3(-0.59, 0.96, -0.265),
    new Vector3(-0.56, 1.06, -0.115),
    new Vector3(-0.51, 1.16, 0.015),
    new Vector3(0, 1.19, -0.035),
    new Vector3(0.51, 1.16, 0.015),
    new Vector3(0.56, 1.06, -0.115),
    new Vector3(0.59, 0.96, -0.265),
  ]);
  const frame = new Mesh(new TubeGeometry(arch, 48, 0.032, 8), material);
  // The lower seal follows the dash and covers the exposed rear seam of the hood.
  const seal = new CatmullRomCurve3([
    new Vector3(-0.59, 0.95, -0.265),
    new Vector3(-0.47, 0.922, -0.62),
    new Vector3(0, 0.917, -0.83),
    new Vector3(0.47, 0.922, -0.62),
    new Vector3(0.59, 0.95, -0.265),
  ]);
  frame.add(new Mesh(new TubeGeometry(seal, 32, 0.025, 8), material));
  const stem = new BoxGeometry(0.022, 0.07, 0.022).translate(0, 1.155, -0.035);
  frame.add(new Mesh(stem, material));
  return frame;
}

/** The Gallardo's static ring is a metre from the driver. Use the complete moving assembly instead. */
export function fitControls(source: Object3D, cabin: Object3D) {
  const car = new Group();
  for (const child of source.children) {
    if (child.name !== "steering_wheel") car.add(child.clone());
  }
  for (const child of cabin.children) {
    if (child.name === "interior") continue;
    const control = child.clone();
    control.position.z -= 0.05;
    control.position.y -= 0.035;
    car.add(control);
  }
  return car;
}
