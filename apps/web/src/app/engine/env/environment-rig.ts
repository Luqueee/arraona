import { CircleGeometry, Color, FogExp2, HemisphereLight, Mesh, MeshBasicMaterial, Scene, Vector3 } from "three";
import { SunLight } from "three/addons/lights/SunLight.js";
import { SunLightNode } from "three/addons/lights/SunLightNode.js";
import { horizonColor } from "@arraona/engine";
import { addScaled, SUN_IRRADIANCE } from "./solar";
import { makeSkyline, WALL_RADIUS } from "./skyline";
import { makeGpuSky } from "./gpu-sky";
/** Share of the light that each metre of summer air takes away: down in the streets, and from high above them. */
const HAZE = { street: 0.00085, above: 0.0004 };
const GROUND_ALBEDO = new Color(0.2, 0.185, 0.165);
const WALL_ALBEDO = new Color(0.52, 0.485, 0.44);

export function createRig() {
  const fog = new FogExp2(0xffffff, HAZE.street);
  const sky = makeGpuSky(fog.color);
  // Sky writes at the far plane. Let opaque scenery reject hidden clouds before
  // shading them, but keep the sky behind the blended water and detail passes.
  sky.object.renderOrder = 0.5;
  SunLight.registerNode(SunLightNode);
  const sun = new SunLight(0xffffff, SUN_IRRADIANCE);
  const urbanAmbient = new HemisphereLight(new Color(0.32, 0.37, 0.48), new Color(0.2, 0.17, 0.14), 0);
  sun.castShadow = true;
  sun.shadow.camera.near = 0.5;
  sun.shadow.bias = -0.00012;
  sun.shadow.normalBias = 0.035;

  const envScene = new Scene();
  const envSky = makeGpuSky(fog.color);
  envSky.hideSun();
  const bounce = new Mesh(new CircleGeometry(400, 48).rotateX(-Math.PI / 2), new MeshBasicMaterial());
  bounce.position.y = -4;
  const night = { value: 0 };
  const skyline = makeSkyline(night);
  envScene.add(envSky.object, bounce, skyline);
  const glow = new Color();
  const sunward = new Vector3();
  const ahead = new Vector3();
  let headingX = NaN;
  let headingZ = NaN;
  function updateHaze(sunDirection?: Vector3) {
    // A lighting change also replaces the glow. Otherwise only horizontal direction matters.
    if (sunDirection) sunward.copy(sunDirection);
    else if (headingX === ahead.x && headingZ === ahead.z) return;
    headingX = ahead.x;
    headingZ = ahead.z;
    horizonColor(ahead, sunward, fog.color).add(glow);
  }
  return {
    sky,
    sun,
    urbanAmbient,
    envScene,
    envSky,
    bounce,
    skyline,
    night,
    fog,
    glow,
    ahead,
    top: new Vector3(),
    updateHaze,
  };
}

export function updateBounce(rig: ReturnType<typeof createRig>, sky: Color, direct: Color, lamps: Color) {
  // Roughly half of every street lies in shadow and sees half the sky.
  const ground = rig.bounce.material.color.copy(sky).multiplyScalar(0.5);
  addScaled(ground, direct, 0.45 * Math.max(0, rig.sun.position.y));
  ground
    .add(lamps)
    .multiply(GROUND_ALBEDO)
    .multiplyScalar(1 / Math.PI);

  const position = rig.skyline.geometry.getAttribute("position");
  const colors = rig.skyline.geometry.getAttribute("color");
  const wall = new Color();
  // A second diffuse bounce from sunlit walls reaches the shaded side of the street.
  const fill = direct.clone().multiply(WALL_ALBEDO);
  fill.multiplyScalar((0.55 * 0.4 * Math.hypot(rig.sun.position.x, rig.sun.position.z)) / Math.PI);
  for (let i = 0; i < position.count; i++) {
    const facing = -(position.getX(i) * rig.sun.position.x + position.getZ(i) * rig.sun.position.z) / WALL_RADIUS;
    wall.copy(sky).multiplyScalar(0.5).add(fill);
    addScaled(wall, direct, 0.55 * Math.max(0, facing));
    addScaled(wall, ground, 0.5 * Math.PI);
    wall
      .add(lamps)
      .multiply(WALL_ALBEDO)
      .multiplyScalar(1 / Math.PI);
    colors.setXYZ(i, wall.r, wall.g, wall.b);
  }
  colors.needsUpdate = true;
}
