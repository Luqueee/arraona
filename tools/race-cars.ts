// Original low-poly interpretations for Arraona, not manufacturer CAD or racing liveries.
// Regenerate with: bun tools/race-cars.ts
import { mkdir, writeFile } from "node:fs/promises";
import { BoxGeometry, BufferAttribute, BufferGeometry, CylinderGeometry, Group, Mesh, MeshStandardMaterial, TorusGeometry } from "three";
import { GLTFExporter } from "three/addons/exporters/GLTFExporter.js";

// GLTFExporter uses the browser FileReader for its final binary blob.
class NodeFileReader {
  result: string | ArrayBuffer | null = null;
  onloadend: (() => void) | null = null;
  readAsArrayBuffer(blob: Blob) { blob.arrayBuffer().then((data) => { this.result = data; this.onloadend?.(); }); }
  readAsDataURL(blob: Blob) { blob.arrayBuffer().then((data) => { this.result = `data:${blob.type};base64,${Buffer.from(data).toString("base64")}`; this.onloadend?.(); }); }
}
Object.defineProperty(globalThis, "FileReader", { value: NodeFileReader, configurable: true });

type Model = { id: string; name: string; length: number; width: number; height: number; wheelbase: number; track: number; radius: number; wheelWidth: number; cabinFront: number; cabinRear: number; roofFront: number; roofRear: number; round: boolean };
const models: Model[] = [
  { id: "porsche-911-gt3-r", name: "Porsche 911 GT3 R", length: 4.59, width: 2, height: 1.28, wheelbase: 2.507, track: 1.68, radius: .33, wheelWidth: .31, cabinFront: -.76, cabinRear: 1.38, roofFront: -.25, roofRear: .65, round: true },
  // The Mercedes is now exported separately by tools/blender/driving_amg.py.
];
const mat = (name: string, color: number, roughness = .5, metalness = 0) => { const m = new MeshStandardMaterial({ color, roughness, metalness }); m.name = name; return m; };
const paint = mat("paint", 0xe7e8e5, .25, .2), trim = mat("trim", 0x15191c), rubber = mat("rubber", 0x111315, .9), rim = mat("rim", 0x555d64, .3, .7), glassMat = mat("glass", 0x485a69, .2), head = mat("lamp_head", 0xfff0d7), tail = mat("lamp_tail", 0xc51b20), cabin = mat("cabin", 0x202327);
function box(parent: Group, material: MeshStandardMaterial, size: [number, number, number], pos: [number, number, number], angle = 0) { const mesh = new Mesh(new BoxGeometry(size[0], size[1], size[2]), material); mesh.position.set(pos[0], pos[1], pos[2]); mesh.rotation.x = angle; parent.add(mesh); return mesh; }
function surface(parent: Group, material: MeshStandardMaterial, vertices: number[][], indices: number[]) { const geo = new BufferGeometry(); geo.setAttribute("position", new BufferAttribute(new Float32Array(vertices.flat()), 3)); geo.setAttribute("uv", new BufferAttribute(new Float32Array(vertices.length * 2), 2)); geo.setIndex(indices); geo.computeVertexNormals(); const mesh = new Mesh(geo, material); parent.add(mesh); return mesh; }
function point(root: Group, name: string, xyz: [number, number, number]) { const p = new Group(); p.name = name; p.position.set(xyz[0], xyz[1], xyz[2]); root.add(p); }
function build(m: Model) {
  const root = new Group(), body = new Group(), glass = new Group(), shadow = new Group(); body.name = "body"; glass.name = "glass"; shadow.name = "shadow"; root.add(body, glass, shadow);
  const half = m.length / 2, w = m.width / 2, ax = m.wheelbase / 2;
  // Cross-sections with real wheel openings; the wheel centres sit at +/- wheelbase/2.
  const verts: number[][] = [], faces: number[] = [], sections = 96, columns = 13;
  // Longitudinal stations describe width and deck height independently. The 911
  // has high front wings and a fastback tail; the AMG has a long, low bonnet.
  const stations: [number, number, number][] = m.round
    ? [[-1,.78,.57],[-.83,.91,.67],[-.58,.99,.76],[-.3,.96,.78],[.1,.94,.79],[.5,1,.80],[.78,.97,.76],[1,.86,.67]]
    : [[-1,.82,.59],[-.8,.93,.67],[-.56,1,.75],[-.25,.95,.77],[.15,.94,.79],[.53,1,.80],[.8,.96,.75],[1,.84,.64]];
  const profile = (t: number, column: 1 | 2) => {
    let i = 0;
    while (i < stations.length - 2 && t > stations[i+1]![0]) i++;
    const a = stations[i]!, b = stations[i+1]!, f = (t-a[0])/(b[0]-a[0]);
    const smooth = f*f*(3-2*f);
    return a[column] + (b[column]-a[column])*smooth;
  };
  for (let i = 0; i <= sections; i++) {
    const z = -half + m.length * i / sections, t = z / half;
    const wide = w * profile(t, 1);
    const arch = Math.max(...[-ax, ax].map((c) => { const d = Math.abs(z - c), r = m.radius + .08; return d < r ? m.radius + Math.sqrt(r * r - d * d) : .14; }));
    const top = profile(t, 2);
    const frontWing = Math.exp(-Math.pow((z+ax)/.48,2));
    const rearWing = Math.exp(-Math.pow((z-ax)/.52,2));
    const shoulder = top + (m.round ? .10 : .065)*frontWing + .045*rearWing;
    // From left sill, over the rounded shoulder and crowned deck, to right sill.
    const sideTop = Math.max(arch+.005, shoulder-.105);
    const cross: [number, number][] = [[-1,arch],[-1,sideTop],[-.96,shoulder-.025],[-.86,shoulder],[-.70,top+.018],[-.42,top+.008],[0,top],[.42,top+.008],[.70,top+.018],[.86,shoulder],[.96,shoulder-.025],[1,sideTop],[1,arch]];
    const rearBlend = Math.max(0, (t-.72)/.28);
    for (const [x,y] of cross) verts.push([x*wide,y,z + .09*rearBlend*rearBlend*(1-x*x)]);
    if (i) for (let j = 0; j < columns-1; j++) { const a = (i-1)*columns+j, b = i*columns+j; faces.push(a,b,a+1,b,b+1,a+1); }
  }
  surface(body, paint, verts, faces);
  // Independent end caps retain hard bumper edges and close the silhouette.
  for (const rear of [false, true]) {
    const cap = rear ? verts.slice(-columns) : verts.slice(0, columns);
    const triangles: number[] = [];
    for (let j=1;j<columns-1;j++) triangles.push(0,j,j+1);
    surface(body, paint, cap, rear ? triangles.reverse() : triangles);
  }
  box(body, trim, [m.width * .68,.055,m.length-.12], [0,.16,0]);
  const b = .77, h = m.height, low = w * .77, high = w * .60;
  const v = [[-low,b,m.cabinFront],[low,b,m.cabinFront],[-high,h,m.roofFront],[high,h,m.roofFront],[-high,h,m.roofRear],[high,h,m.roofRear],[-low,b,m.cabinRear],[low,b,m.cabinRear]];
  surface(glass, glassMat, v, [0,2,1,1,2,3, 0,6,2,2,6,4, 1,3,7,3,5,7, 6,7,4,4,7,5]);
  surface(body, paint, v, [2,4,3,3,4,5]);
  // Windscreen pillars and a cross-brace beneath the rear glass.
  for (const side of [-1,1]) {
    for (const [bottom,top] of [[m.cabinFront,m.roofFront],[m.cabinRear,m.roofRear]] as const) {
      const pillar = box(body, paint, [.065,.06,Math.hypot(high-low,h-b,top-bottom)], [side*(low+high)/2,(b+h)/2,(bottom+top)/2]);
      pillar.lookAt(side*high,h,top);
    }
    const brace = box(body, rim, [.032,.032,Math.hypot(2*high,.38,.16)], [0,1.02,m.roofRear-.055]);
    brace.lookAt(side*high,1.21,m.roofRear-.135);
    box(body, trim, [.13,.06,.12], [side*w*.91,.89,m.cabinFront+.16]);
    box(body, paint, [.21,.095,.15], [side*w*1.03,.94,m.cabinFront+.16]);
  }
  box(body, cabin, [w * 1.35,.075,m.cabinRear-m.cabinFront], [0,.79,(m.cabinRear+m.cabinFront)/2]);
  // Splitter, diffuser, wing and its uprights are intentionally unbranded.
  box(body, trim, [m.width * .91,.05,.35], [0,.13,-half+.10]);
  box(body, trim, [m.width * .83,.10,.26], [0,.18,half-.1]);
  box(body, trim, [m.width * .94,.065,.30], [0,m.height-.01,half-.20]);
  // Curved fascia follows the convex tail instead of a flat, full-width panel.
  const rearZ = (x: number) => half+.015+.09*(1-(x/(w*.84))**2);
  const rearPanel = (material: MeshStandardMaterial, points: [number, number][], offset = 0) => {
    const vertices = points.map(([x,y]) => [x,y,rearZ(x)+offset]);
    const centerX = points.reduce((sum, point) => sum+point[0], 0)/points.length;
    const centerY = points.reduce((sum, point) => sum+point[1], 0)/points.length;
    vertices.push([centerX,centerY,rearZ(centerX)+offset]);
    const indices: number[] = [];
    for (let i=0;i<points.length;i++) indices.push(points.length,i,(i+1)%points.length);
    surface(body, material, vertices, indices);
  };
  if (m.round) {
    rearPanel(trim, [[-.68,.29],[.68,.29],[.73,.40],[-.73,.40]]);
    rearPanel(tail, [[-.71,.61],[.71,.61],[.71,.635],[-.71,.635]]);
  } else {
    // Recessed central outlet and separate corner vents leave the painted bumper visible.
    rearPanel(trim, [[-.48,.26],[.48,.26],[.53,.39],[.45,.43],[-.45,.43],[-.53,.39]]);
    for (const y of [.30,.34,.38]) rearPanel(rim, [[-.40,y],[.40,y],[.40,y+.006],[-.40,y+.006]], .004);
    for (const side of [-1,1]) {
      const x = side*.65;
      const panel: [number, number][] = [[x-side*.12,.29],[x+side*.12,.31],[x+side*.13,.43],[x-side*.10,.43]];
      rearPanel(trim, side > 0 ? panel : panel.reverse());
      for (const y of [.33,.36,.39]) {
        const slat: [number, number][] = [[x-side*.08,y],[x+side*.08,y],[x+side*.08,y+.006],[x-side*.08,y+.006]];
        rearPanel(rim, side > 0 ? slat : slat.reverse(), .004);
      }
      const lamp: [number, number][] = [[side*.40,.575],[side*.76,.59],[side*.76,.615],[side*.43,.625],[side*.38,.605]];
      rearPanel(tail, side > 0 ? lamp : lamp.reverse());
    }
    rearPanel(tail, [[-.055,.22],[.055,.22],[.045,.255],[-.045,.255]]);
  }
  for (let i=-3;i<=3;i++) box(body, trim, [.025,.17,.48], [i*.205,.16,half-.035], -.12);
  for (const side of [-1,1]) {
    box(body, trim, [.045,.55,.10], [side*w*.60,1.01,half-.23]);
    box(body, trim, [.024,.195,.385], [side*w*.94,m.height-.02,half-.20], -.09);
    const exhaust = new Mesh(new CylinderGeometry(.064,.061,.16,16), rim);
    const outlet = new Mesh(new CylinderGeometry(.052,.052,.012,16), rubber);
    if (m.round) {
      exhaust.position.set(side*.20,.315,half+.015);
      exhaust.rotation.x = Math.PI/2;
      outlet.position.set(side*.20,.315,half+.10);
      outlet.rotation.x = Math.PI/2;
    } else {
      // The long-bonnet GT exits through the side sill, ahead of the rear wheel.
      exhaust.position.set(side*(w*.96+.02),.285,-.22);
      exhaust.rotation.z = Math.PI/2;
      outlet.position.set(side*(w*.96+.105),.285,-.22);
      outlet.rotation.z = Math.PI/2;
    }
    body.add(exhaust, outlet);
    box(body, trim, [.055,.08,m.length*.39], [side*w*.99,.20,.02]);
    if (m.round) {
      // Raised oval lamps sit on the front wing rather than the bumper.
      const lamp = new Mesh(new CylinderGeometry(.125,.125,.035,20), head);
      lamp.scale.set(1,1,1.3); lamp.rotation.x = -1.05;
      lamp.position.set(side*w*.69,.70,-half+.30); body.add(lamp);
      box(body, trim, [.20,.018,.28], [side*w*.53,.803,-.90]);
    } else {
      // Swept headlamps and separate LED strips follow the wide front corners.
      const x = side*w*.60, z = -half-.018;
      surface(body, trim, [[x-side*.19,.56,z],[x+side*.19,.59,z],[x+side*.15,.68,z],[x-side*.13,.66,z]], side < 0 ? [0,1,2,0,2,3] : [0,2,1,0,3,2]);
      surface(body, head, [[x-side*.16,.592,z-.004],[x+side*.16,.611,z-.004],[x+side*.12,.653,z-.004],[x-side*.11,.642,z-.004]], side < 0 ? [0,1,2,0,2,3] : [0,2,1,0,3,2]);
      box(body, trim, [.075,.018,.45], [side*w*.42,.778,-1.06]);
      box(body, trim, [.025,.12,.28], [side*w*.96,.58,.47]);
    }
  }
  if (!m.round) {
    // Panamericana-inspired tapered intake with a dark surround and vertical slats.
    const z = -half-.025;
    surface(body, trim, [[-.55,.28,z],[.55,.28,z],[.48,.55,z],[-.48,.55,z]], [0,2,1,0,3,2]);
    for(let i=-6;i<=6;i++) box(body, rim, [.012,.235-.035*Math.abs(i)/6,.012], [i*.074,.415,z-.008]);
    for (const side of [-1,1]) {
      box(body, trim, [.23,.12,.025], [side*.69,.34,z]);
      box(body, trim, [.035,.13,.06], [side*.79,.35,z-.012]);
    }
  } else {
    box(body, trim, [.85,.12,.035], [0,.31,-half-.012]);
    for (const side of [-1,1]) box(body, trim, [.26,.12,.035], [side*.62,.32,-half-.012]);
  }
  for (const side of [-1,1]) for (const [front,z] of [[true,-ax],[false,ax]] as const) {
    const wheel = new Group(); wheel.name = `wheel_${front ? "F" : "R"}${side < 0 ? "L" : "R"}`; wheel.position.set(side*m.track/2,m.radius,z); root.add(wheel);
    const tyre = new Mesh(new CylinderGeometry(m.radius,m.radius,m.wheelWidth,24), rubber); tyre.rotation.z = Math.PI/2; wheel.add(tyre);
    const hub = new Mesh(new CylinderGeometry(m.radius*.68,m.radius*.68,m.wheelWidth+.008,24), trim); hub.rotation.z = Math.PI/2; wheel.add(hub);
    const ring = new Mesh(new TorusGeometry(m.radius*.64,.012,6,24), rim);
    ring.rotation.y = Math.PI/2; ring.position.x = side*(m.wheelWidth/2+.009); wheel.add(ring);
    const spokes: number[][] = [], spokeFaces: number[] = [], x = side*(m.wheelWidth/2+.012);
    for (let n=0;n<10;n++) {
      const a = n*Math.PI/5, b = a+.13, inner = m.radius*.17, outer = m.radius*.61, k = spokes.length;
      spokes.push([x,Math.cos(a-.10)*inner,Math.sin(a-.10)*inner],[x,Math.cos(a+.10)*inner,Math.sin(a+.10)*inner],[x,Math.cos(b+.055)*outer,Math.sin(b+.055)*outer],[x,Math.cos(b-.055)*outer,Math.sin(b-.055)*outer]);
      spokeFaces.push(...(side > 0 ? [k,k+2,k+1,k,k+3,k+2] : [k,k+1,k+2,k,k+2,k+3]));
    }
    surface(wheel, rim, spokes, spokeFaces);
    const disc = new Mesh(new CylinderGeometry(m.radius*.14,m.radius*.14,m.wheelWidth+.03,16), rim); disc.rotation.z = Math.PI/2; wheel.add(disc);
  }
  // Shadow mesh and driver/camera points use the same car-space convention as the built-ins.
  box(shadow, paint, [m.width*.88,.45,m.length*.92], [0,.48,0]);
  const driverZ = (m.roofFront+m.roofRear)/2; point(root,"driver_eye",[-.38,1.04,driverZ]); point(root,"driver_hip",[-.38,.32,driverZ]); point(root,"bonnet_eye",[0,.91,m.cabinFront-.12]); point(root,"lamp",[w*.67,.65,-half+.1]);
  const steering = new Group(); steering.name = "steering_wheel"; steering.position.set(-.38,.80,driverZ-.4); root.add(steering); steering.add(new Mesh(new TorusGeometry(.17,.018,8,24),trim));
  point(root,"exhaust_0",[m.round ? -.20 : -.66,.315,half+.05]);
  point(root,"exhaust_1",[m.round ? .20 : .66,.315,half+.05]);
  return root;
}
function thumbnail(m: Model) {
  const front = m.round ? 190 : 220, roof = m.round ? 300 : 360;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 230"><path fill="#d5d9d8" stroke="#31383c" stroke-width="5" d="M52 157 L75 125 L${front} 106 L${roof} 61 L${roof+125} 63 L500 106 L575 115 L600 148 L590 175 L52 175Z"/><path fill="#42515c" d="M${front+15} 108 L${roof+12} 69 L${roof+62} 69 L${roof+60} 108Z M${roof+69} 69 L${roof+119} 70 L487 108 L${roof+69} 108Z"/><path stroke="#20272b" stroke-width="9" d="M535 70 H610 M565 70 V112 M65 175 H590"/><circle cx="160" cy="171" r="39" fill="#16191b"/><circle cx="160" cy="171" r="22" fill="#89959a"/><circle cx="490" cy="171" r="39" fill="#16191b"/><circle cx="490" cy="171" r="22" fill="#89959a"/><path stroke="#e9b23a" stroke-width="5" d="M72 126 H110"/><path stroke="#de3932" stroke-width="6" d="M565 119 H589"/></svg>`;
}
for (const model of models) {
  const dir = `assets/vehicles/prototypes/${model.id}`; await mkdir(dir, { recursive: true });
  const glb = await new GLTFExporter().parseAsync(build(model), { binary: true });
  await writeFile(`${dir}/car.glb`, Buffer.from(glb as ArrayBuffer));
  await writeFile(`${dir}/side.svg`, thumbnail(model));
}
