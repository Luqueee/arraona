import { DoubleSide } from "three";
import {
  abs,
  attribute,
  clamp,
  dFdx,
  dFdy,
  float,
  floor,
  fract,
  mix,
  normalView,
  positionView,
  screenCoordinate,
  select,
  smoothstep,
  step,
  uv,
  vec2,
} from "three/tsl";
import { MeshStandardNodeMaterial, type Node } from "three/webgpu";

type Scalar = Node<"float">;
type Vector2 = Node<"vec2">;

function band(x: Scalar, center: Scalar, half: Scalar, width: Scalar) {
  return clamp(
    half
      .sub(abs(x.sub(center)))
      .div(width)
      .add(0.5),
    0,
    1,
  ).mul(float(1).min(half.mul(2).div(width)));
}

function bars(x: Scalar, half: Scalar, pitch: Scalar, width: Scalar) {
  return mix(band(x, float(0), half, width), half.mul(2).div(pitch), smoothstep(0.4, 1, width.div(pitch)));
}

function ring(x: Scalar, y: Scalar, radius: number, width: Scalar) {
  return band(vec2(x, y).length(), float(radius), float(0.006), width);
}

function aerial(size: Vector2, width: Vector2) {
  const p = uv();
  const x = p.x.sub(size.x.mul(0.5));
  const top = size.y.sub(0.35);
  const mast = band(x, float(0), float(0.018), width.x);
  const boom = band(p.y, top, float(0.012), width.y);
  const span = float(0.24).mul(float(1).sub(p.x.div(size.x).mul(0.45)));
  const elements = band(fract(p.x.div(0.16)).mul(0.16), float(0.08), float(0.006), width.x)
    .mul(step(top.sub(0.24), p.y))
    .mul(step(p.y, top.add(0.24)))
    .mul(step(abs(p.y.sub(top)), span));
  const brace = band(p.y, top.sub(0.75), float(0.01), width.y).mul(step(abs(x), 0.35));
  return mast.max(boom).max(elements).max(brace);
}

function ornamental(size: Vector2, width: Vector2, pitch: Scalar, plain: Scalar) {
  const p = uv();
  const x = fract(p.x.div(pitch)).mul(pitch).sub(pitch.mul(0.5));
  const wm = width.x.max(width.y);
  const ornament = smoothstep(0.012, 0.03, wm).oneMinus();
  const wide = pitch.mul(2);
  const cx = fract(p.x.div(wide)).mul(wide).sub(pitch);
  const cy = p.y.sub(0.165);
  const collar = clamp(
    float(1)
      .sub(vec2(x.div(0.019), p.y.sub(size.y.mul(0.58)).div(0.035)).length())
      .mul(0.019)
      .div(wm)
      .add(0.5),
    0,
    1,
  );
  const decoration = plain
    .max(band(p.y, size.y.sub(0.17), float(0.008), width.y))
    .max(band(p.y, float(0.26), float(0.008), width.y))
    .max(ring(x, p.y.sub(size.y).add(0.107), 0.045, wm))
    .max(ring(cx, cy, 0.078, wm))
    .max(ring(abs(cx).sub(0.036), cy, 0.032, wm))
    .max(collar);
  const distant = step(p.y, 0.26).add(step(size.y.sub(0.17), p.y).mul(step(p.y, size.y)));
  return mix(plain.max(distant.mul(0.24)), decoration, ornament);
}

function railCoverage() {
  const p = uv();
  const data = attribute("aRail", "vec4");
  const size = data.xy.mul(0.001);
  const style = floor(data.z.add(0.5));
  const width = vec2(vec2(dFdx(p.x), dFdy(p.x)).length(), vec2(dFdx(p.y), dFdy(p.y)).length()).max(0.0001);
  const handrail = band(p.y, size.y.sub(0.022), float(0.022), width.y);
  const foot = band(p.y, float(0.07), float(0.01), width.y);
  const pitch = size.x.div(floor(size.x.div(0.115).add(0.5)).max(1));
  const x = fract(p.x.div(pitch)).mul(pitch).sub(pitch.mul(0.5));
  const vertical = bars(x, float(0.0075), pitch, width.x).mul(step(0.02, p.y)).mul(step(p.y, size.y));
  const plain = handrail.max(foot).max(vertical);
  const gap = size.y.sub(0.1).div(6);
  const line = bars(fract(p.y.div(gap)).mul(gap).sub(gap.mul(0.5)), float(0.009), gap, width.y).mul(step(p.y, size.y));
  const post = band(fract(p.x.div(1.1).add(0.5)).mul(1.1), float(0.55), float(0.018), width.x);
  const horizontal = handrail.max(line).max(post);
  const glassPost = band(fract(p.x.div(1.2)).mul(1.2), float(0), float(0.02), width.x);
  const glass = handrail.max(glassPost).max(clamp(size.y.sub(p.y).div(width.y).add(0.5), 0, 1).mul(0.34));
  const stonePitch = size.x.div(floor(size.x.div(0.24).add(0.5)).max(1));
  const stoneX = fract(p.x.div(stonePitch)).mul(stonePitch).sub(stonePitch.mul(0.5));
  const t = p.y.div(size.y);
  const belly = t
    .sub(0.32)
    .mul(5.5)
    .abs()
    .pow(2)
    .negate()
    .exp()
    .mul(0.05)
    .add(0.035)
    .add(step(0.86, t).mul(0.03))
    .add(step(t, 0.1).mul(0.03));
  const stone = bars(stoneX, belly, stonePitch, width.x)
    .mul(step(p.y, size.y))
    .max(band(p.y, size.y.sub(0.06), float(0.06), width.y));
  const regular = select(style.equal(1), ornamental(size, width, pitch, plain), plain);
  const ordinary = select(
    style.equal(2),
    horizontal,
    select(style.equal(3), glass, select(style.equal(5), stone, regular)),
  ).mul(step(p.y, size.y.add(width.y)));
  const ironTurn = clamp(x.div(0.008), -1, 1).mul(smoothstep(0.004, 0.012, width.x).oneMinus());
  const stoneTurn = clamp(stoneX.div(belly), -1, 1);
  const turn = select(style.equal(5), stoneTurn, select(style.lessThan(2), ironTurn, float(0)));
  return { coverage: select(style.equal(4), aerial(size, width), ordinary), turn };
}

/** Creates filtered procedural railings for all building styles. */
export function createRail() {
  const rail = new MeshStandardNodeMaterial({
    name: "building-rail",
    roughness: 0.62,
    side: DoubleSide,
    transparent: true,
    depthWrite: false,
    alphaTest: 0.004,
  });
  const { coverage, turn } = railCoverage();
  rail.colorNode = attribute("aColor", "vec4").rgb.pow(2.2);
  rail.opacityNode = coverage.mul(smoothstep(60, 110, positionView.length()).oneMinus());
  const railSide = dFdx(positionView.negate())
    .mul(dFdx(uv().x))
    .add(dFdy(positionView.negate()).mul(dFdy(uv().x)))
    .add(0.000001)
    .normalize();
  rail.normalNode = normalView.add(railSide.mul(turn).mul(0.9)).normalize();
  const dither = fract(fract(screenCoordinate.xy.dot(vec2(0.06711056, 0.00583715))).mul(52.9829189)).add(0.02);
  rail.maskShadowNode = coverage.greaterThanEqual(dither);
  return rail;
}
