import { expect, test } from "bun:test";
import { Group, Mesh, Scene, SpotLight, Vector3, type WebGLRenderer } from "three";
import { CARS } from "@arraona/shared";
import { RearView } from "../../apps/web/src/entities/actors/vehicle/cabin";

/** True when three would draw or light with the object: it and every ancestor is visible. */
function rendered(object: Group | Mesh | SpotLight) {
  for (let node: typeof object.parent | typeof object = object; node; node = node.parent)
    if (!node.visible) return false;
  return true;
}

test("the mirror view leaves out the car but keeps its lamps, so the light count never changes", () => {
  const scene = new Scene();
  const car = new Group();
  const body = new Mesh();
  const distant = new Group();
  distant.visible = false;
  const lamp = new SpotLight();
  car.add(body, distant, lamp);
  scene.add(car);

  const seen: boolean[][] = [];
  const gl = {
    autoClear: true,
    shadowMap: { autoUpdate: true, needsUpdate: false },
    getRenderTarget: () => null,
    setRenderTarget: () => {},
    render: () => seen.push([rendered(body), rendered(lamp)]),
  } as unknown as WebGLRenderer;
  const view = new RearView(car, CARS.vallesa, [0, 1, 0], true);
  view.update(gl, scene, new Vector3(0, 1, 0), 1);
  view.dispose();

  expect(seen).toEqual([[false, true]]);
  expect([body.visible, distant.visible, lamp.visible]).toEqual([true, false, true]);
});
