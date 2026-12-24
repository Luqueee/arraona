// Original low-poly interpretations for Arraona, not manufacturer CAD or racing liveries.
// Regenerate with: bun tools/vehicles/race-cars.ts
import { mkdir, writeFile } from "node:fs/promises";
import {
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  CylinderGeometry,
  Group,
  Mesh,
  MeshStandardMaterial,
  TorusGeometry,
} from "three";
import { GLTFExporter } from "three/addons/exporters/GLTFExporter.js";

// GLTFExporter uses the browser FileReader for its final binary blob.
class NodeFileReader {
  result: string | ArrayBuffer | null = null;
  onloadend: (() => void) | null = null;
  readAsArrayBuffer(blob: Blob) {
    blob.arrayBuffer().then((data) => {
      this.result = data;
      this.onloadend?.();
    });
  }
  readAsDataURL(blob: Blob) {
    blob.arrayBuffer().then((data) => {
      this.result = `data:${blob.type};base64,${Buffer.from(data).toString("base64")}`;
      this.onloadend?.();
    });
  }
}
Object.defineProperty(globalThis, "FileReader", { value: NodeFileReader, configurable: true });

type Model = {
  id: string;
  name: string;
  length: number;
  width: number;
  height: number;
  wheelbase: number;
  track: number;
  radius: number;
  wheelWidth: number;
  cabinFront: number;
  cabinRear: number;
  roofFront: number;
  roofRear: number;
  round: boolean;
};
const models: Model[] = [
  {
    id: "porsche-911-gt3-r",
    name: "Porsche 911 GT3 R",
    length: 4.59,
    width: 2,
    height: 1.28,
    wheelbase: 2.507,
    track: 1.68,
    radius: 0.33,
    wheelWidth: 0.31,
    cabinFront: -0.76,
    cabinRear: 1.38,
    roofFront: -0.25,
    roofRear: 0.65,
    round: true,
  },
  // The Mercedes is now exported separately by tools/blender/driving/europe/driving-amg.py.
];
const mat = (name: string, color: number, roughness = 0.5, metalness = 0) => {
  const m = new MeshStandardMaterial({ color, roughness, metalness });
  m.name = name;
  return m;
};
const paint = mat("paint", 0xe7e8e5, 0.25, 0.2),
  trim = mat("trim", 0x15191c),
  rubber = mat("rubber", 0x111315, 0.9),
  rim = mat("rim", 0x555d64, 0.3, 0.7),
  glassMat = mat("glass", 0x485a69, 0.2),
  head = mat("lamp_head", 0xfff0d7),
  tail = mat("lamp_tail", 0xc51b20),
  cabin = mat("cabin", 0x202327);
function box(
  parent: Group,
  material: MeshStandardMaterial,
  size: [number, number, number],
  pos: [number, number, number],
  angle = 0,
) {
  const mesh = new Mesh(new BoxGeometry(size[0], size[1], size[2]), material);
  mesh.position.set(pos[0], pos[1], pos[2]);
  mesh.rotation.x = angle;
  parent.add(mesh);
  return mesh;
}
function surface(parent: Group, material: MeshStandardMaterial, vertices: number[][], indices: number[]) {
  const geo = new BufferGeometry();
  geo.setAttribute("position", new BufferAttribute(new Float32Array(vertices.flat()), 3));
  geo.setAttribute("uv", new BufferAttribute(new Float32Array(vertices.length * 2), 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  const mesh = new Mesh(geo, material);
  parent.add(mesh);
  return mesh;
}
function point(root: Group, name: string, xyz: [number, number, number]) {
  const p = new Group();
  p.name = name;
  p.position.set(xyz[0], xyz[1], xyz[2]);
  root.add(p);
}
function build(m: Model) {
  const root = new Group(),
    body = new Group(),
    glass = new Group(),
    shadow = new Group();
  body.name = "body";
  glass.name = "glass";
  shadow.name = "shadow";
  root.add(body, glass, shadow);
  const half = m.length / 2,
    w = m.width / 2,
    ax = m.wheelbase / 2;
  // Cross-sections with real wheel openings; the wheel centres sit at +/- wheelbase/2.
  const verts: number[][] = [],
    faces: number[] = [],
    sections = 96,
    columns = 13;
  // Longitudinal stations describe width and deck height independently. The 911
  // has high front wings and a fastback tail; the AMG has a long, low bonnet.
  const stations: [number, number, number][] = m.round
    ? [
        [-1, 0.78, 0.57],
        [-0.83, 0.91, 0.67],
        [-0.58, 0.99, 0.76],
        [-0.3, 0.96, 0.78],
        [0.1, 0.94, 0.79],
        [0.5, 1, 0.8],
        [0.78, 0.97, 0.76],
        [1, 0.86, 0.67],
      ]
    : [
        [-1, 0.82, 0.59],
        [-0.8, 0.93, 0.67],
        [-0.56, 1, 0.75],
        [-0.25, 0.95, 0.77],
        [0.15, 0.94, 0.79],
        [0.53, 1, 0.8],
        [0.8, 0.96, 0.75],
        [1, 0.84, 0.64],
      ];
  const profile = (t: number, column: 1 | 2) => {
    let i = 0;
    while (i < stations.length - 2 && t > stations[i + 1]![0]) i++;
    const a = stations[i]!,
      b = stations[i + 1]!,
      f = (t - a[0]) / (b[0] - a[0]);
    const smooth = f * f * (3 - 2 * f);
    return a[column] + (b[column] - a[column]) * smooth;
  };
  for (let i = 0; i <= sections; i++) {
    const z = -half + (m.length * i) / sections,
      t = z / half;
    const wide = w * profile(t, 1);
    const arch = Math.max(
      ...[-ax, ax].map((c) => {
        const d = Math.abs(z - c),
          r = m.radius + 0.08;
        return d < r ? m.radius + Math.sqrt(r * r - d * d) : 0.14;
      }),
    );
    const top = profile(t, 2);
    const frontWing = Math.exp(-Math.pow((z + ax) / 0.48, 2));
    const rearWing = Math.exp(-Math.pow((z - ax) / 0.52, 2));
    const shoulder = top + (m.round ? 0.1 : 0.065) * frontWing + 0.045 * rearWing;
    // From left sill, over the rounded shoulder and crowned deck, to right sill.
    const sideTop = Math.max(arch + 0.005, shoulder - 0.105);
    const cross: [number, number][] = [
      [-1, arch],
      [-1, sideTop],
      [-0.96, shoulder - 0.025],
      [-0.86, shoulder],
      [-0.7, top + 0.018],
      [-0.42, top + 0.008],
      [0, top],
      [0.42, top + 0.008],
      [0.7, top + 0.018],
      [0.86, shoulder],
      [0.96, shoulder - 0.025],
      [1, sideTop],
      [1, arch],
    ];
    const rearBlend = Math.max(0, (t - 0.72) / 0.28);
    for (const [x, y] of cross) verts.push([x * wide, y, z + 0.09 * rearBlend * rearBlend * (1 - x * x)]);
    if (i)
      for (let j = 0; j < columns - 1; j++) {
        const a = (i - 1) * columns + j,
          b = i * columns + j;
        faces.push(a, b, a + 1, b, b + 1, a + 1);
      }
  }
  surface(body, paint, verts, faces);
  // Independent end caps retain hard bumper edges and close the silhouette.
  for (const rear of [false, true]) {
    const cap = rear ? verts.slice(-columns) : verts.slice(0, columns);
    const triangles: number[] = [];
    for (let j = 1; j < columns - 1; j++) triangles.push(0, j, j + 1);
    surface(body, paint, cap, rear ? triangles.reverse() : triangles);
  }
  box(body, trim, [m.width * 0.68, 0.055, m.length - 0.12], [0, 0.16, 0]);
  const b = 0.77,
    h = m.height,
    low = w * 0.77,
    high = w * 0.6;
  const v = [
    [-low, b, m.cabinFront],
    [low, b, m.cabinFront],
    [-high, h, m.roofFront],
    [high, h, m.roofFront],
    [-high, h, m.roofRear],
    [high, h, m.roofRear],
    [-low, b, m.cabinRear],
    [low, b, m.cabinRear],
  ];
  surface(glass, glassMat, v, [0, 2, 1, 1, 2, 3, 0, 6, 2, 2, 6, 4, 1, 3, 7, 3, 5, 7, 6, 7, 4, 4, 7, 5]);
  surface(body, paint, v, [2, 4, 3, 3, 4, 5]);
  // Windscreen pillars and a cross-brace beneath the rear glass.
  for (const side of [-1, 1]) {
    for (const [bottom, top] of [
      [m.cabinFront, m.roofFront],
      [m.cabinRear, m.roofRear],
    ] as const) {
      const pillar = box(
        body,
        paint,
        [0.065, 0.06, Math.hypot(high - low, h - b, top - bottom)],
        [(side * (low + high)) / 2, (b + h) / 2, (bottom + top) / 2],
      );
      pillar.lookAt(side * high, h, top);
    }
    const brace = box(body, rim, [0.032, 0.032, Math.hypot(2 * high, 0.38, 0.16)], [0, 1.02, m.roofRear - 0.055]);
    brace.lookAt(side * high, 1.21, m.roofRear - 0.135);
    box(body, trim, [0.13, 0.06, 0.12], [side * w * 0.91, 0.89, m.cabinFront + 0.16]);
    box(body, paint, [0.21, 0.095, 0.15], [side * w * 1.03, 0.94, m.cabinFront + 0.16]);
  }
  box(body, cabin, [w * 1.35, 0.075, m.cabinRear - m.cabinFront], [0, 0.79, (m.cabinRear + m.cabinFront) / 2]);
  // Splitter, diffuser, wing and its uprights are intentionally unbranded.
  box(body, trim, [m.width * 0.91, 0.05, 0.35], [0, 0.13, -half + 0.1]);
  box(body, trim, [m.width * 0.83, 0.1, 0.26], [0, 0.18, half - 0.1]);
  box(body, trim, [m.width * 0.94, 0.065, 0.3], [0, m.height - 0.01, half - 0.2]);
  // Curved fascia follows the convex tail instead of a flat, full-width panel.
  const rearZ = (x: number) => half + 0.015 + 0.09 * (1 - (x / (w * 0.84)) ** 2);
  const rearPanel = (material: MeshStandardMaterial, points: [number, number][], offset = 0) => {
    const vertices = points.map(([x, y]) => [x, y, rearZ(x) + offset]);
    const centerX = points.reduce((sum, point) => sum + point[0], 0) / points.length;
    const centerY = points.reduce((sum, point) => sum + point[1], 0) / points.length;
    vertices.push([centerX, centerY, rearZ(centerX) + offset]);
    const indices: number[] = [];
    for (let i = 0; i < points.length; i++) indices.push(points.length, i, (i + 1) % points.length);
    surface(body, material, vertices, indices);
  };
  if (m.round) {
    rearPanel(trim, [
      [-0.68, 0.29],
      [0.68, 0.29],
      [0.73, 0.4],
      [-0.73, 0.4],
    ]);
    rearPanel(tail, [
      [-0.71, 0.61],
      [0.71, 0.61],
      [0.71, 0.635],
      [-0.71, 0.635],
    ]);
  } else {
    // Recessed central outlet and separate corner vents leave the painted bumper visible.
    rearPanel(trim, [
      [-0.48, 0.26],
      [0.48, 0.26],
      [0.53, 0.39],
      [0.45, 0.43],
      [-0.45, 0.43],
      [-0.53, 0.39],
    ]);
    for (const y of [0.3, 0.34, 0.38])
      rearPanel(
        rim,
        [
          [-0.4, y],
          [0.4, y],
          [0.4, y + 0.006],
          [-0.4, y + 0.006],
        ],
        0.004,
      );
    for (const side of [-1, 1]) {
      const x = side * 0.65;
      const panel: [number, number][] = [
        [x - side * 0.12, 0.29],
        [x + side * 0.12, 0.31],
        [x + side * 0.13, 0.43],
        [x - side * 0.1, 0.43],
      ];
      rearPanel(trim, side > 0 ? panel : panel.reverse());
      for (const y of [0.33, 0.36, 0.39]) {
        const slat: [number, number][] = [
          [x - side * 0.08, y],
          [x + side * 0.08, y],
          [x + side * 0.08, y + 0.006],
          [x - side * 0.08, y + 0.006],
        ];
        rearPanel(rim, side > 0 ? slat : slat.reverse(), 0.004);
      }
      const lamp: [number, number][] = [
        [side * 0.4, 0.575],
        [side * 0.76, 0.59],
        [side * 0.76, 0.615],
        [side * 0.43, 0.625],
        [side * 0.38, 0.605],
      ];
      rearPanel(tail, side > 0 ? lamp : lamp.reverse());
    }
    rearPanel(tail, [
      [-0.055, 0.22],
      [0.055, 0.22],
      [0.045, 0.255],
      [-0.045, 0.255],
    ]);
  }
  for (let i = -3; i <= 3; i++) box(body, trim, [0.025, 0.17, 0.48], [i * 0.205, 0.16, half - 0.035], -0.12);
  for (const side of [-1, 1]) {
    box(body, trim, [0.045, 0.55, 0.1], [side * w * 0.6, 1.01, half - 0.23]);
    box(body, trim, [0.024, 0.195, 0.385], [side * w * 0.94, m.height - 0.02, half - 0.2], -0.09);
    const exhaust = new Mesh(new CylinderGeometry(0.064, 0.061, 0.16, 16), rim);
    const outlet = new Mesh(new CylinderGeometry(0.052, 0.052, 0.012, 16), rubber);
    if (m.round) {
      exhaust.position.set(side * 0.2, 0.315, half + 0.015);
      exhaust.rotation.x = Math.PI / 2;
      outlet.position.set(side * 0.2, 0.315, half + 0.1);
      outlet.rotation.x = Math.PI / 2;
    } else {
      // The long-bonnet GT exits through the side sill, ahead of the rear wheel.
      exhaust.position.set(side * (w * 0.96 + 0.02), 0.285, -0.22);
      exhaust.rotation.z = Math.PI / 2;
      outlet.position.set(side * (w * 0.96 + 0.105), 0.285, -0.22);
      outlet.rotation.z = Math.PI / 2;
    }
    body.add(exhaust, outlet);
    box(body, trim, [0.055, 0.08, m.length * 0.39], [side * w * 0.99, 0.2, 0.02]);
    if (m.round) {
      // Raised oval lamps sit on the front wing rather than the bumper.
      const lamp = new Mesh(new CylinderGeometry(0.125, 0.125, 0.035, 20), head);
      lamp.scale.set(1, 1, 1.3);
      lamp.rotation.x = -1.05;
      lamp.position.set(side * w * 0.69, 0.7, -half + 0.3);
      body.add(lamp);
      box(body, trim, [0.2, 0.018, 0.28], [side * w * 0.53, 0.803, -0.9]);
    } else {
      // Swept headlamps and separate LED strips follow the wide front corners.
      const x = side * w * 0.6,
        z = -half - 0.018;
      surface(
        body,
        trim,
        [
          [x - side * 0.19, 0.56, z],
          [x + side * 0.19, 0.59, z],
          [x + side * 0.15, 0.68, z],
          [x - side * 0.13, 0.66, z],
        ],
        side < 0 ? [0, 1, 2, 0, 2, 3] : [0, 2, 1, 0, 3, 2],
      );
      surface(
        body,
        head,
        [
          [x - side * 0.16, 0.592, z - 0.004],
          [x + side * 0.16, 0.611, z - 0.004],
          [x + side * 0.12, 0.653, z - 0.004],
          [x - side * 0.11, 0.642, z - 0.004],
        ],
        side < 0 ? [0, 1, 2, 0, 2, 3] : [0, 2, 1, 0, 3, 2],
      );
      box(body, trim, [0.075, 0.018, 0.45], [side * w * 0.42, 0.778, -1.06]);
      box(body, trim, [0.025, 0.12, 0.28], [side * w * 0.96, 0.58, 0.47]);
    }
  }
  if (!m.round) {
    // Panamericana-inspired tapered intake with a dark surround and vertical slats.
    const z = -half - 0.025;
    surface(
      body,
      trim,
      [
        [-0.55, 0.28, z],
        [0.55, 0.28, z],
        [0.48, 0.55, z],
        [-0.48, 0.55, z],
      ],
      [0, 2, 1, 0, 3, 2],
    );
    for (let i = -6; i <= 6; i++)
      box(body, rim, [0.012, 0.235 - (0.035 * Math.abs(i)) / 6, 0.012], [i * 0.074, 0.415, z - 0.008]);
    for (const side of [-1, 1]) {
      box(body, trim, [0.23, 0.12, 0.025], [side * 0.69, 0.34, z]);
      box(body, trim, [0.035, 0.13, 0.06], [side * 0.79, 0.35, z - 0.012]);
    }
  } else {
    box(body, trim, [0.85, 0.12, 0.035], [0, 0.31, -half - 0.012]);
    for (const side of [-1, 1]) box(body, trim, [0.26, 0.12, 0.035], [side * 0.62, 0.32, -half - 0.012]);
  }
  for (const side of [-1, 1])
    for (const [front, z] of [
      [true, -ax],
      [false, ax],
    ] as const) {
      const wheel = new Group();
      wheel.name = `wheel_${front ? "F" : "R"}${side < 0 ? "L" : "R"}`;
      wheel.position.set((side * m.track) / 2, m.radius, z);
      root.add(wheel);
      const tyre = new Mesh(new CylinderGeometry(m.radius, m.radius, m.wheelWidth, 24), rubber);
      tyre.rotation.z = Math.PI / 2;
      wheel.add(tyre);
      const hub = new Mesh(new CylinderGeometry(m.radius * 0.68, m.radius * 0.68, m.wheelWidth + 0.008, 24), trim);
      hub.rotation.z = Math.PI / 2;
      wheel.add(hub);
      const ring = new Mesh(new TorusGeometry(m.radius * 0.64, 0.012, 6, 24), rim);
      ring.rotation.y = Math.PI / 2;
      ring.position.x = side * (m.wheelWidth / 2 + 0.009);
      wheel.add(ring);
      const spokes: number[][] = [],
        spokeFaces: number[] = [],
        x = side * (m.wheelWidth / 2 + 0.012);
      for (let n = 0; n < 10; n++) {
        const a = (n * Math.PI) / 5,
          b = a + 0.13,
          inner = m.radius * 0.17,
          outer = m.radius * 0.61,
          k = spokes.length;
        spokes.push(
          [x, Math.cos(a - 0.1) * inner, Math.sin(a - 0.1) * inner],
          [x, Math.cos(a + 0.1) * inner, Math.sin(a + 0.1) * inner],
          [x, Math.cos(b + 0.055) * outer, Math.sin(b + 0.055) * outer],
          [x, Math.cos(b - 0.055) * outer, Math.sin(b - 0.055) * outer],
        );
        spokeFaces.push(...(side > 0 ? [k, k + 2, k + 1, k, k + 3, k + 2] : [k, k + 1, k + 2, k, k + 2, k + 3]));
      }
      surface(wheel, rim, spokes, spokeFaces);
      const disc = new Mesh(new CylinderGeometry(m.radius * 0.14, m.radius * 0.14, m.wheelWidth + 0.03, 16), rim);
      disc.rotation.z = Math.PI / 2;
      wheel.add(disc);
    }
  // Shadow mesh and driver/camera points use the same car-space convention as the built-ins.
  box(shadow, paint, [m.width * 0.88, 0.45, m.length * 0.92], [0, 0.48, 0]);
  const driverZ = (m.roofFront + m.roofRear) / 2;
  point(root, "driver_eye", [-0.38, 1.04, driverZ]);
  point(root, "driver_hip", [-0.38, 0.32, driverZ]);
  point(root, "bonnet_eye", [0, 0.91, m.cabinFront - 0.12]);
  point(root, "lamp", [w * 0.67, 0.65, -half + 0.1]);
  const steering = new Group();
  steering.name = "steering_wheel";
  steering.position.set(-0.38, 0.8, driverZ - 0.4);
  root.add(steering);
  steering.add(new Mesh(new TorusGeometry(0.17, 0.018, 8, 24), trim));
  point(root, "exhaust_0", [m.round ? -0.2 : -0.66, 0.315, half + 0.05]);
  point(root, "exhaust_1", [m.round ? 0.2 : 0.66, 0.315, half + 0.05]);
  return root;
}
function thumbnail(m: Model) {
  const front = m.round ? 190 : 220,
    roof = m.round ? 300 : 360;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 230"><path fill="#d5d9d8" stroke="#31383c" stroke-width="5" d="M52 157 L75 125 L${front} 106 L${roof} 61 L${roof + 125} 63 L500 106 L575 115 L600 148 L590 175 L52 175Z"/><path fill="#42515c" d="M${front + 15} 108 L${roof + 12} 69 L${roof + 62} 69 L${roof + 60} 108Z M${roof + 69} 69 L${roof + 119} 70 L487 108 L${roof + 69} 108Z"/><path stroke="#20272b" stroke-width="9" d="M535 70 H610 M565 70 V112 M65 175 H590"/><circle cx="160" cy="171" r="39" fill="#16191b"/><circle cx="160" cy="171" r="22" fill="#89959a"/><circle cx="490" cy="171" r="39" fill="#16191b"/><circle cx="490" cy="171" r="22" fill="#89959a"/><path stroke="#e9b23a" stroke-width="5" d="M72 126 H110"/><path stroke="#de3932" stroke-width="6" d="M565 119 H589"/></svg>`;
}
for (const model of models) {
  const dir = `assets/vehicles/prototypes/${model.id}`;
  await mkdir(dir, { recursive: true });
  const glb = await new GLTFExporter().parseAsync(build(model), { binary: true });
  await writeFile(`${dir}/car.glb`, Buffer.from(glb as ArrayBuffer));
  await writeFile(`${dir}/side.svg`, thumbnail(model));
}
