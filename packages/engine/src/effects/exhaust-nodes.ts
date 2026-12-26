import { AdditiveBlending, type Vector3 } from "three";
import { MeshBasicNodeMaterial, type Node } from "three/webgpu";
import {
  Fn,
  Loop,
  attribute,
  cameraProjectionMatrix,
  float,
  mix,
  modelViewMatrix,
  positionGeometry,
  smoothstep,
  uniform,
  varying,
  vec2,
  vec3,
  vec4,
  viewportCoordinate,
} from "three/tsl";

/** Value noise used by the volumetric exhaust jet. */
function noise3(point: Node<"vec3">) {
  const cell = point.floor();
  const f = point.fract();
  const blend = f.mul(f).mul(f.mul(-2).add(3));
  const hash = (v: Node<"vec3">) => {
    const p = v.mul(vec3(0.1031, 0.113, 0.0973)).fract();
    const q = p.add(p.dot(p.yxz.add(33.33)));
    return q.x.add(q.y).mul(q.z).fract();
  };
  const lower = hash(cell)
    .mix(hash(cell.add(vec3(1, 0, 0))), blend.x)
    .mix(hash(cell.add(vec3(0, 1, 0))).mix(hash(cell.add(vec3(1, 1, 0))), blend.x), blend.y);
  const upper = hash(cell.add(vec3(0, 0, 1)))
    .mix(hash(cell.add(vec3(1, 0, 1))), blend.x)
    .mix(hash(cell.add(vec3(0, 1, 1))).mix(hash(cell.add(vec3(1, 1, 1))), blend.x), blend.y);
  return lower.mix(upper, blend.z);
}

function exhaustUniforms(eyeValue: Vector3, values: { time: number; flame: number; glow: number }) {
  const material = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: AdditiveBlending });
  material.toneMapped = false;
  const eye = uniform(eyeValue);
  const time = uniform(0).onRenderUpdate(() => values.time);
  const flame = uniform(1).onRenderUpdate(() => values.flame);
  const glow = uniform(1).onRenderUpdate(() => values.glow);
  return { material, eye, time, flame, glow };
}

function exhaustSetup(eyeValue: Vector3, values: { time: number; flame: number; glow: number }) {
  const { material, eye, time, flame, glow } = exhaustUniforms(eyeValue, values);
  const origin = attribute("origin", "vec4");
  const aim = attribute("aim", "vec4");
  // Not "trait", which WGSL reserves.
  const trait = attribute("flameTrait", "vec4");
  const age = time.sub(origin.w).div(aim.w);
  const jet = trait.x.lessThan(0.5);
  const ground = trait.x.lessThan(1.5);
  const bumper = trait.x.lessThan(2.5);
  const axis = aim.xyz.normalize();
  const side = vec3(0, 1, 0).cross(axis).normalize();
  const above = axis.cross(side);
  const grown = aim.xyz
    .length()
    .mul(float(0.6).mix(float(1), smoothstep(0, 0.25, age)))
    .mul(float(1).sub(age.mul(0.25)));
  const start = origin.xyz;
  const jetPosition = start
    .add(side.mul(positionGeometry.x.mul(2).mul(trait.y)))
    .add(above.mul(positionGeometry.y.mul(2).mul(trait.y)))
    .add(axis.mul(positionGeometry.z.add(0.5).mul(grown)));
  const groundPosition = vec3(
    start.x.add(positionGeometry.x.mul(2).mul(trait.y)),
    0.025,
    start.z.sub(positionGeometry.y.mul(2).mul(trait.y)),
  );
  const bumperPosition = start.add(vec3(positionGeometry.xy.mul(trait.y).mul(2), 0));
  return {
    material,
    eye,
    flame,
    glow,
    origin,
    aim,
    trait,
    age,
    jet,
    ground,
    bumper,
    axis,
    side,
    above,
    grown,
    start,
    jetPosition,
    groundPosition,
    bumperPosition,
  };
}

function exhaustPosition(context: ReturnType<typeof exhaustSetup>) {
  const { material, eye, aim, trait, age, jet, ground, bumper, start, jetPosition, groundPosition, bumperPosition } =
    context;
  const seconds = age.mul(aim.w);
  const velocity = aim.xyz.add(vec3(0, seconds.mul(-9.8), 0));
  const centre = start.add(aim.xyz.mul(seconds)).add(vec3(0, seconds.mul(seconds).mul(-4.9), 0));
  const middle = vec3(centre.x, centre.y.max(0.02), centre.z);
  const sparkAxis = velocity.normalize();
  const across = sparkAxis.cross(eye.sub(middle)).normalize();
  const sparkPosition = middle
    .add(across.mul(positionGeometry.x.mul(2).mul(trait.y)))
    .add(sparkAxis.mul(positionGeometry.y).mul(velocity.length().mul(0.014).add(0.02)));
  const position = jet.select(jetPosition, ground.select(groundPosition, bumper.select(bumperPosition, sparkPosition)));
  const clip = cameraProjectionMatrix.mul(modelViewMatrix.mul(vec4(position, 1)));
  const closer = cameraProjectionMatrix.mul(
    modelViewMatrix.mul(vec4(position.add(eye.sub(position).normalize().mul(0.45)), 1)),
  );
  const z = jet.not().and(ground).select(closer.z.div(closer.w).mul(clip.w), clip.z);
  const projected = vec4(clip.xy, z, clip.w);
  material.vertexNode = age
    .lessThan(0)
    .or(age.greaterThanEqual(1))
    .select(vec4(2, 2, 2, 1), projected);

  return { ...context, position };
}

function exhaustRay(context: ReturnType<typeof exhaustPosition>) {
  const { eye, jet, position, side, above, axis, trait, grown, start } = context;
  const at = varying(jet.select(position, vec3(positionGeometry.xy.mul(2), 0)));
  const ray = at.sub(eye).normalize();
  const u = side.div(trait.y);
  const v = above.div(trait.y);
  const w = axis.div(grown);
  const from = eye.sub(start);
  const a = vec3(from.dot(u), from.dot(v), from.dot(w));
  const direction = vec3(ray.dot(u), ray.dot(v), ray.dot(w));
  const d = direction.add(
    vec3(
      direction.x.equal(0).select(0.00001, 0),
      direction.y.equal(0).select(0.00001, 0),
      direction.z.equal(0).select(0.00001, 0),
    ),
  );
  const t0 = vec3(-1, -1, 0).sub(a).div(d);
  const t1 = vec3(1).sub(a).div(d);
  const low = t0.min(t1);
  const high = t0.max(t1);
  const near = low.x.max(low.y).max(low.z).max(0);
  const far = high.x.min(high.y).min(high.z);
  const stride = far.sub(near).max(0).div(12);
  const jitter = viewportCoordinate.dot(vec2(0.06711056, 0.00583715)).fract().mul(52.9829189).fract();
  return { ...context, at, ray, a, d, near, stride, jitter };
}

function exhaustVolume(context: ReturnType<typeof exhaustRay>) {
  const { near, stride, jitter, a, d, age, trait, eye, ray, flame } = context;
  const volume = Fn(() => {
    const light = vec3(0).toVar();
    Loop(12, ({ i }) => {
      const t = near.add(stride.mul(float(i).add(jitter)));
      const p = a.add(d.mul(t));
      const s = p.z;
      const q = vec3(p.xy.mul(1.5), s.mul(3.2).sub(age.mul(5))).add(vec3(17, 31, 53).mul(trait.w));
      const eddies = noise3(q)
        .mul(0.65)
        .add(noise3(q.mul(2.7).add(9)).mul(0.35));
      const r = p.xy.length();
      const width = float(0.2)
        .mix(float(0.8), smoothstep(0, 0.55, s))
        .mul(float(1).sub(smoothstep(0.55, 1, s).mul(0.7)));
      const density = smoothstep(0, 0.45, width.sub(r).add(eddies.sub(0.55).mul(s.mul(1.3).add(0.3))))
        .mul(float(1).sub(smoothstep(0.4, 0.95, s.add(float(0.5).sub(eddies).mul(1.1)).add(age.mul(0.35)))))
        .mul(smoothstep(0, 0.07, eye.y.add(ray.y.mul(t))));
      const heat = s.add(r.mul(0.3)).add(age.mul(0.3)).add(float(0.5).sub(eddies).mul(0.5));
      const core = mix(vec3(0.45, 0.8, 2.1), vec3(1.7, 0.42, 0.03), smoothstep(0.1, 0.36, heat));
      const tint = mix(core, vec3(0.75, 0.09, 0.004), smoothstep(0.45, 0.95, heat));
      light.addAssign(
        tint.mul(density.mul(density)).mul(
          float(1).add(
            float(1)
              .sub(smoothstep(0, 0.4, s))
              .mul(2.4),
          ),
        ),
      );
    });
    return light.mul(stride).mul(11).mul(flame).mul(trait.z.mul(0.75).add(0.45)).mul(float(1).sub(age).max(0).pow(1.3));
  })();
  return volume;
}

/** Instanced exhaust geometry and volumetric light. */
export function exhaustNodes(eyeValue: Vector3, values: { time: number; flame: number; glow: number }) {
  const context = exhaustRay(exhaustPosition(exhaustSetup(eyeValue, values)));
  const { material, age, eye, start, ground, trait, at, glow, flame, jet, bumper } = context;
  const volume = exhaustVolume(context);
  const fade = float(1).sub(age);
  const facing = eye.sub(start).normalize().z;
  const strength = ground.select(trait.z, trait.z.mul(facing.mul(facing)));
  const edge = float(1).sub(at.xy.dot(at.xy)).max(0);
  const reflected = vec3(1, 0.33, 0.05).mul(glow).mul(strength).mul(edge.pow(4)).mul(fade);
  const sparkEdge = float(1)
    .sub(at.x.mul(at.x))
    .mul(float(1).sub(at.y.mul(at.y)));
  const spark = mix(vec3(1, 0.2, 0.03), vec3(1, 0.7, 0.3), fade)
    .mul(flame)
    .mul(0.8)
    .mul(sparkEdge)
    .mul(fade);
  material.colorNode = jet.select(volume, bumper.select(reflected, spark));
  return material;
}
