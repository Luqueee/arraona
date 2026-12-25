import { CONFIG } from '../../constants.ts';

const LIGHT_COUNT = CONFIG.lightsCount;

export const DEFAULT_COLOR: [number, number, number] = [0.9, 0.9, 0.9];

/** https://github.com/Scthe/WebFX/blob/master/src/shaders/sintel.frag.glsl#L135 */
export const SNIPPET_SHADING = /* wgsl */ `

const LIGHT_COUNT = ${LIGHT_COUNT}u;
const PI: f32 = ${Math.PI};


struct Material {
  positionWS: vec3f,
  normal: vec3f,
  toEye: vec3f,
  // disney pbr:
  albedo: vec3f,
  roughness: f32,
  isMetallic: f32,
  // ao: f32
};

struct Light {
  position: vec3f,
  color: vec3f,
  intensity: f32
};

fn unpackLight(pos: vec3f, color: vec4f, light: ptr<function, Light>) {
  (*light).position = pos;
  (*light).color = color.rgb;
  (*light).intensity = color.a;
}


fn dotMax0 (n: vec3f, toEye: vec3f) -> f32 {
  return max(0.0, dot(n, toEye));
}

fn doShading(
  material: Material,
  ambientLight: vec4f,
  lights: array<Light, ${LIGHT_COUNT}>
) -> vec3f {
  let ambient = ambientLight.rgb * ambientLight.a; // * material.ao;
  var radianceSum = vec3(0.0);

  // this used to be a for-loop, but wgpu's Naga complains:
  // let light = lights[i];
  //                    ^ The expression may only be indexed by a constant
  radianceSum += disneyPBR(material, lights[0]);
  radianceSum += disneyPBR(material, lights[1]);

  return ambient + radianceSum;
}

/////////////////////////////
/////////////////////////////
/// Config

const AMBIENT_LIGHT = vec4f(1., 1., 1., 0.05);
const LIGHT_FAR = 99999.0;

fn fillLightsData(
  lights: ptr<function, array<Light, LIGHT_COUNT>>
){
  (*lights)[0].position = vec3f(LIGHT_FAR, LIGHT_FAR, 0); // world space
  (*lights)[0].color = vec3f(1., 0.95, 0.8);
  // (*lights)[0].color = vec3f(1., 0.0, 0.0); // RED for testing
  (*lights)[0].intensity = 1.5;

  (*lights)[1].position = vec3f(-LIGHT_FAR, -LIGHT_FAR / 3.0, LIGHT_FAR / 3.0); // world space
  (*lights)[1].color = vec3f(0.8, 0.8, 1.);
  // (*lights)[1].color = vec3f(0.0, 0.0, 1.); // BLUE for testing
  (*lights)[1].intensity = 0.7;
}

// Four banks of panel parameters follow the mip tiles.
fn unpackBytes(v:vec3f) -> vec3f {
  return select(v*12.92,1.055*pow(v,vec3f(1.0/2.4))-0.055,v>vec3f(0.0031308));
}
fn tileSample(tex:texture_2d<f32>, smp:sampler, tile:vec2f, uv:vec2f, level:i32) -> vec3f {
  let width = f32(512 >> u32(level));
  let origin = select(vec2f(2048-8*width,2576),vec2f(0),level==0);
  let pixel = origin + tile*width + 0.5 + fract(uv)*(width-1.0);
  return textureSampleLevel(tex,smp,pixel/vec2f(2048,4096),0.0).rgb;
}
// Set by streetColor for glazed pixels and consumed by windowFinish after lighting.
var<private> windowPane: f32 = 0.0;
// Frames and shutters keep their flat normal instead of the wall relief.
var<private> joinery: bool = false;

fn hash21(v: vec2f) -> f32 {
  return fract(sin(dot(v, vec2f(127.1,311.7))) * 43758.5453);
}
fn valueNoise(v: vec2f) -> f32 {
  let i = floor(v);
  let f = fract(v);
  let s = f*f*(3.0-2.0*f);
  return mix(mix(hash21(i), hash21(i+vec2f(1,0)), s.x), mix(hash21(i+vec2f(0,1)), hash21(i+vec2f(1,1)), s.x), s.y);
}

// Glass shows a ray-boxed room behind it and reflects the sky and the opposite street.
fn windowFinish(lit: vec3f, p: vec3f, n: vec3f, eye: vec3f, sun: vec3f, sunLight: vec3f, skyLight: vec3f) -> vec3f {
  if (windowPane <= 0.0) { return lit; }
  let d = normalize(p-eye);
  let t = vec3f(n.z,0.0,-n.x);
  let cell = vec2f(dot(p.xz, t.xz)/2.2, p.y/3.0);
  let room = floor(cell);
  let seed = hash21(room);
  let size = vec3f(2.2, 3.0, 1.6 + seed*1.8);
  let origin = vec3f(fract(cell.x)*size.x, fract(cell.y)*size.y, 0.0);
  var ray = vec3f(dot(d,t), d.y, max(-dot(d,n), 0.05));
  ray = select(ray, vec3f(0.0001), abs(ray) < vec3f(0.0001));
  let walls = (select(vec3f(0.0), size, ray > vec3f(0.0)) - origin) / ray;
  let travel = min(walls.x, min(walls.y, walls.z));
  let hit = origin + ray*travel;
  var surface = 0.55;
  if (travel == walls.y) { surface = select(0.3, 0.8, ray.y > 0.0); }
  if (travel == walls.z) { surface = 0.45 + 0.4*step(0.5, hash21(floor(hit.xy*vec2f(1.4,1.1))+room)); }
  let tone = mix(vec3f(0.62,0.48,0.34), vec3f(0.42,0.47,0.55), hash21(room+7.0));
  var inside = tone * surface * skyLight.g * 0.075 * (1.0 - 0.6*hit.z/size.z);
  // Half of the flats keep a curtain drawn across part of the opening.
  let curtain = hash21(room+3.0);
  if (curtain > 0.5 && fract(cell.x) < (curtain-0.5)*1.5) {
    let fold = 0.82 + 0.18*sin(cell.x*90.0);
    inside = mix(vec3f(0.55,0.51,0.44), vec3f(0.42,0.2,0.15), step(0.82,curtain)) * fold * skyLight.g * 0.16;
  }
  let tilt = (vec3f(seed, hash21(room+1.0), hash21(room+2.0)) - 0.5) * 0.035;
  let normal = normalize(n + tilt);
  let r = reflect(d, normal);
  let facing = clamp(-dot(d, normal), 0.0, 1.0);
  let fresnel = 0.09 + 0.91*pow(1.0-facing, 5.0);
  let roofline = 0.12 + 0.22*valueNoise(vec2f(atan2(r.z,r.x)*9.0, 0.5));
  let opposite = mix(vec3f(0.19,0.13,0.09), vec3f(0.42,0.36,0.29), valueNoise(vec2f(atan2(r.z,r.x)*31.0, r.y*22.0)));
  let above = mix(skyLight*0.95, skyLight*vec3f(0.45,0.55,0.72), clamp(r.y*1.4,0.0,1.0));
  let environment = mix(opposite*(0.35+sunLight.g*0.09), above, smoothstep(roofline-0.015, roofline+0.015, r.y));
  let glint = pow(max(dot(r,sun),0.0), 900.0) * sunLight * 3.0;
  return inside*(1.0-fresnel) + environment*fresnel + glint*fresnel;
}

fn streetColor(tex: texture_2d<f32>, smp: sampler, uv: vec2f, p: vec3f, n: vec3f) -> vec3f {
  let packed = uv * vec2f(8192,32);
  let key = vec2i(floor(packed));
  let layer = clamp(key.y, 0, 19);
  let id = vec2i(key.x%2048,3900+6*(key.x/2048));
  let tint = textureLoad(tex,id,0).rgb;
  let scale = array<f32,20>(6,4,2,2.4,3,2,2,1,4,1,2.4,2.2,1.3,0.8,3,2.4,3.6,2.9,1.12,2);
  let local = (fract(packed)-0.25)*128.0;
  let ground = (local-32.0)*16.0;
  let side = vec2f(dot(p.xz,vec2f(n.z,-n.x)), -p.y);
  let plane = select(side,p.xz,abs(n.y)>0.6);
  let coord = select(plane,ground,layer<10 && layer!=8) / scale[layer];
  let tile = vec2f(f32(layer%4),f32(layer/4));
  let footprint = max(length(dpdx(p)),length(dpdy(p))) * (512.0/scale[layer]);
  let lod = clamp(log2(max(footprint,1.0)),0.0,5.0);
  let low = i32(lod);
  let photo = mix(tileSample(tex,smp,tile,coord,low),tileSample(tex,smp,tile,coord,min(5,low+1)),fract(lod));
  let heightSpan = fwidth(p.y);
  // Derived from world position: the packed UV is too quantised to differentiate.
  let panelSpan = length(fwidth(p))/2.5;
  // Broad tonal drift breaks up visible texture repetition on large surfaces.
  let drift = 0.84 + 0.2*valueNoise(plane*0.23) + 0.1*valueNoise(plane*1.9);
  if (layer == 8) { return vec3f(0.82,0.80,0.73) * (0.75 + photo) * drift; }
  if (layer < 10) { return photo * mix(1.0, drift, 0.7); }
  if (layer >= 18) { return tint; }
  let opening = unpackBytes(textureLoad(tex,id+vec2i(0,1),0).rgb);
  let frame = textureLoad(tex,id+vec2i(0,2),0).rgb;
  let trim = textureLoad(tex,id+vec2i(0,3),0).rgb;
  let shutter = textureLoad(tex,id+vec2i(0,4),0).rgb;
  let info = unpackBytes(textureLoad(tex,id+vec2i(0,5),0).rgb);
  let mode = i32(round(info.g*255.0));
  let panel = fract(local);
  let dx = abs(panel.x - 0.5)-opening.x*0.5;
  let dy = panel.y - opening.y;
  let edge = max(dx,max(-dy,dy-opening.z));
  if (mode>0 && edge<0.0) {
    joinery = true;
    // Reveal: the lintel and one jamb shade the recessed joinery.
    let lintel = smoothstep(0.0, 0.09, opening.z-dy);
    let jamb = smoothstep(0.0, 0.045, panel.x-0.5+opening.x*0.5);
    let recess = mix(0.32, 1.0, lintel) * mix(0.55, 1.0, jamb);
    let slatFade = clamp(1.0 - heightSpan/0.045, 0.0, 1.0);
    let slat = 1.0 + (smoothstep(0.0, 0.35, fract(p.y/0.085)) - 0.75) * 0.55 * slatFade;
    // Mullions and frames narrower than a pixel only shimmer, so drop them far away.
    if (panelSpan < 0.012 && (abs(panel.x-0.5)<0.008 || edge > -0.017)) {return frame*recess;}
    if (mode==5 || mode==7 || mode==10) {return frame*0.82*slat*recess*drift;}
    let seed = fract(sin(dot(floor(local),vec2f(12.9898,78.233)))*43758.5453);
    // Blinds are lowered to a different height in every window.
    let lowered = 1.0 - fract(seed*7.31);
    if (seed<info.r && any(shutter>vec3f(0)) && dy/max(opening.z,0.001) > lowered*0.8) {
      return shutter*0.8*slat*recess;
    }
    windowPane = 1.0;
    return vec3f(0.02);
  }
  let wall = select(tint,trim,mode>0 && edge<info.b*0.17);
  // Rain streaks run down from each sill.
  let under = mode>0 && dx<0.012 && dy<0.0 && dy>-0.22;
  let streak = valueNoise(vec2f(side.x*14.0, side.y*1.3));
  let stain = select(0.0, smoothstep(-0.22, 0.0, dy)*smoothstep(0.45,0.85,streak)*0.28, under);
  return wall * mix(vec3f(1),photo*2.0,select(1.0,0.75,layer<12)) * drift * (1.0-stain);
}

struct RoadMaterial {
  color: vec3f,
  normal: vec3f,
  roughness: f32,
  ao: f32,
}

// Keep the encoded UV intact: it also identifies facades and material metadata.
fn roadMaterial(tex: texture_2d_array<f32>, smp: sampler, uv: vec2f, p: vec3f, n: vec3f, albedo: vec3f) -> RoadMaterial {
  var result = RoadMaterial(albedo,n,0.8,1.0);
  let packed = uv * vec2f(8192,32);
  let layer = i32(floor(packed.y));
  let span = length(fwidth(p));
  if (layer >= 10 && layer < 15 && abs(n.y) < 0.3 && windowPane == 0.0 && !joinery) {
    let scale = array<f32,5>(2.4,2.2,1.3,0.8,3.0);
    let metres = scale[layer-10];
    let side = vec2f(dot(p.xz,vec2f(n.z,-n.x)), -p.y);
    let bump = textureSampleLevel(tex,smp,fract(side/metres),4+layer-10,0.0).xyz*2.0-1.0;
    // The maps have no mips: flatten them before a pixel spans several texels.
    let strength = 0.9*clamp(2.0-span*512.0/metres,0.0,1.0);
    let tangent = normalize(vec3f(n.z,0.0,-n.x));
    result.normal = normalize(tangent*bump.x*strength + vec3f(0,1,0)*bump.y*strength + n*max(bump.z,0.2));
    return result;
  }
  if (layer > 1 || abs(n.y) < 0.6) { return result; }
  let ground = p.xz;
  let sampleUV = fract(ground / 2.5);
  let photo = textureSampleLevel(tex,smp,sampleUV,0,0.0);
  if (photo.a < 0.5) { return result; }
  let srgb = photo.rgb;
  let linear = select(srgb/12.92,pow((srgb+0.055)/1.055,vec3f(2.4)),srgb>vec3f(0.04045));
  let normalMap = textureSampleLevel(tex,smp,sampleUV,1,0.0).xyz*2.0-1.0;
  let tangent = normalize(vec3f(1,0,0)-n*n.x);
  let bitangent = normalize(cross(tangent,n));
  result.normal = normalize(tangent*normalMap.x*0.48 + bitangent*normalMap.y*0.48 + n*max(normalMap.z,0.1));
  result.roughness = clamp(textureSampleLevel(tex,smp,sampleUV,2,0.0).r,0.38,1.0);
  result.ao = mix(0.7,1.0,textureSampleLevel(tex,smp,sampleUV,3,0.0).r);
  let coarse = textureSampleLevel(tex,smp,fract(ground * 0.047),2,0.0).r;
  let variation = smoothstep(0.35,0.85,coarse);
  let resurfaced = smoothstep(0.71,0.75,coarse + 0.15*srgb.r);
  let dirt = smoothstep(0.5,0.8,variation*photo.g) * 0.06;
  let aggregate = mix(linear,vec3f(dot(linear,vec3f(0.2126,0.7152,0.0722))),0.72);
  result.color = aggregate * (0.69 + variation*0.18 - resurfaced*0.14) + vec3f(0.10,0.075,0.045)*dirt;
  result.roughness = max(0.32,result.roughness-0.1*resurfaced);
  return result;
}

// Only car glass is traced (its own pass writes 1.0). Facade windows keep the
// reflection computed by windowFinish; 0.5 marks dry road.
fn reflectionMask(tex: texture_2d<f32>, uv: vec2f) -> f32 {
  if (any(textureDimensions(tex) != vec2u(2048,4096))) { return 0.0; }
  return select(0.0,0.5,clamp(i32(floor(uv.y*32.0)),0,19) <= 1);
}
fn surfaceColor(tex: texture_2d<f32>, smp: sampler, uv: vec2f, p: vec3f, n: vec3f) -> vec3f {
  if (all(textureDimensions(tex) == vec2u(2048,4096))) {
    return streetColor(tex,smp,uv,p,n);
  }
  return textureSampleLevel(tex,smp,uv,0.0).rgb;
}

fn createDefaultMaterial(
  material: ptr<function, Material>,
  positionWS: vec4f
){
  let cameraPos = _uniforms.cameraPosition.xyz;
  
  (*material).positionWS = positionWS.xyz;
  (*material).normal = normalFromDerivatives(positionWS);
  (*material).toEye = normalize(cameraPos - positionWS.xyz);
  // brdf params:
  (*material).albedo = vec3f(${DEFAULT_COLOR[0]}, ${DEFAULT_COLOR[1]}, ${DEFAULT_COLOR[2]});
  (*material).roughness = 0.8;
  (*material).isMetallic = 0.0; // oops!
  // material.ao = 1.0;
}

`;
