// Run with: bun run test:models
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

for (const [file, halfTrack, halfWheelbase, radius, boost] of [
  ["car.glb", 0.76, 1.28, 0.315, false],
  ["garbi.glb", 0.77, 1.29, 0.322, true],
]) {
  const data = readFileSync(new URL(`../../public/models/${file}`, import.meta.url));
  assert.equal(data.toString("ascii", 0, 4), "glTF", file);
  const size = data.readUInt32LE(12);
  const gltf = JSON.parse(data.subarray(20, 20 + size));
  const node = (name) => {
    const found = gltf.nodes.find((item) => item.name === name);
    assert(found, `${file}: missing ${name}`);
    return found;
  };
  const mesh = (name) => {
    const part = node(name);
    assert.notEqual(part.mesh, undefined, `${file}: ${name} is not a mesh`);
    return gltf.meshes[part.mesh];
  };
  for (const name of ["body", "interior", "glass", "shadow", "steering_wheel", "wheel_FR"]) {
    for (const primitive of mesh(name).primitives) {
      assert.notEqual(primitive.indices, undefined, `${file}: ${name} has no indices`);
      for (const attr of ["POSITION", "NORMAL", "TEXCOORD_0"])
        assert.notEqual(primitive.attributes[attr], undefined, `${file}: ${name} has no ${attr}`);
    }
  }
  for (const name of [
    "gear_boot",
    "gear_knob",
    "gear_lever",
    "pedal_clutch",
    "pedal_clutch_face",
    "pedal_brake",
    "pedal_brake_face",
    "pedal_throttle",
    "pedal_throttle_face",
    "needle_speed",
    "needle_rpm",
  ])
    node(name);
  if (boost) node("needle_boost");
  for (const [corner, x, z] of [
    ["FL", -halfTrack, -halfWheelbase],
    ["FR", halfTrack, -halfWheelbase],
    ["RL", -halfTrack, halfWheelbase],
    ["RR", halfTrack, halfWheelbase],
  ]) {
    const position = node(`wheel_${corner}`).translation;
    assert(
      position && [x, radius, z].every((v, i) => Math.abs(v - position[i]) < 0.001),
      `${file}: incorrect ${corner} wheel position`,
    );
  }
  const materials = (name) => mesh(name).primitives.map((p) => gltf.materials[p.material].name);
  for (const name of ["paint", "lamp_brake"]) assert(materials("body").includes(name), `${file}: missing ${name}`);
  assert(materials("glass").includes("glass"), `${file}: missing glass material`);
  if (file === "car.glb") {
    for (const level of ["body", "distant"]) {
      const bounds = (name) => {
        const part = mesh(level).primitives.find((p) => gltf.materials[p.material].name === name);
        assert(part, `${level}: missing ${name}`);
        return gltf.accessors[part.attributes.POSITION];
      };
      const brake = bounds("lamp_brake");
      const tail = bounds("lamp_tail");
      assert(Math.abs(brake.min[1] - tail.max[1]) < 0.0001, `${level}: uneven brake and tail light boundary`);
      assert(Math.abs(brake.max[0] - tail.max[0]) < 0.0001, `${level}: uneven indicator boundary`);
    }
  }
  console.log(`${file}: driven-car geometry and controls OK`);
}
