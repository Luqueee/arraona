import { SHADING_MODE_PBR } from '../../constants.ts';
import { SUN } from '../city-sun.ts';
import { SNIPPET_ACES } from '../_shaderSnippets/aces.wgsl.ts';
import { SNIPPET_DITHER } from '../_shaderSnippets/dither.wgsl.ts';
import { FULLSCREEN_TRIANGLE_POSITION } from '../_shaderSnippets/fullscreenTriangle.wgsl.ts';
import { RenderUniformsBuffer } from '../renderUniformsBuffer.ts';

export const SHADER_PARAMS = {
  bindings: {
    renderUniforms: 0,
    textureSrc: 1,
  },
};

///////////////////////////
/// SHADER CODE
///////////////////////////
const b = SHADER_PARAMS.bindings;

export const SHADER_CODE = () => /* wgsl */ `

${FULLSCREEN_TRIANGLE_POSITION}
${SUN}

// Preetham daylight with Arraona's July turbidity, saturation and horizon fade.
fn skyAt(ray: vec3f) -> vec3f {
  let mu = clamp(dot(ray,sunDir),-1.0,1.0);
  let y = max(ray.y,0.03);
  let path = 1.0 / (y + 0.15 * pow(93.885-degrees(acos(y)),-1.253));
  let r = vec3f(5.804543,13.562911,30.265902) * 1.1e-6;
  let m = vec3f(1.839992,2.779802,4.079048) * 1.3888e-6;
  let trans = exp(-(r*8400.0 + m*1250.0)*path);
  let phaseR = 0.0596831 * (1.0 + pow(mu*0.5+0.5,2.0));
  let phaseM = 0.02864789 / pow(1.64-1.6*mu,1.5);
  let energy = 1000.0 * (1.0 - exp(-(1.611073-acos(sunDir.y))/1.5));
  let scatter = energy * (r*phaseR+m*phaseM)/(r+m);
  let air = pow(scatter*(1.0-trans),vec3f(1.5)) * mix(vec3f(1),sqrt(scatter*trans),pow(1.0-sunDir.y,5.0));
  let rgb = (air+0.1*trans)*0.04 + vec3f(0,0.0003,0.00075);
  let sky = 0.21 * mix(vec3f(dot(rgb,vec3f(0.2126,0.7152,0.0722))),rgb,0.5);
  return sky + sunEnergy * 8.0 * smoothstep(0.999982,0.999995,mu);
}
${SNIPPET_DITHER}
${SNIPPET_ACES}

${RenderUniformsBuffer.SHADER_SNIPPET(b.renderUniforms)}

@group(0) @binding(${b.textureSrc})
var _textureSrc: texture_2d<f32>;


@vertex
fn main_vs(
  @builtin(vertex_index) VertexIndex : u32
) -> @builtin(position) vec4f {
  return getFullscreenTrianglePosition(VertexIndex);
}

fn doGamma (color: vec3f, gammaValue: f32) -> vec3f {
  return pow(color, vec3f(1.0 / gammaValue));
}

@fragment
fn film_fs(@builtin(position) position: vec4f) -> @location(0) vec4f {
  return vec4f(textureLoad(_textureSrc, vec2i(position.xy), 0).rgb, 1.0);
}

@fragment
fn main_fs(
  @builtin(position) positionPxF32: vec4<f32>
) -> @location(0) vec4<f32> {
  let fragPositionPx = vec2u(positionPxF32.xy);
  let pixel = textureLoad(_textureSrc, fragPositionPx, 0);
  var color = pixel.rgb;
  
  let shadingMode = getShadingMode(_uniforms.flags);
  if (shadingMode == ${SHADING_MODE_PBR}u) {
    if (pixel.a == 0.0) {
      let clip = positionPxF32.xy / _uniforms.viewport.xy * vec2f(2,-2) + vec2f(-1,1);
      let projection = _uniforms.projMatrix;
      let ray = normalize(vec3f(clip / vec2f(projection[0].x,projection[1].y),-1));
      color = skyAt((vec4f(ray,0) * _uniforms.viewMatrix).xyz);
    }
    let gamma = _uniforms.colorMgmt.x;
    let exposure = _uniforms.colorMgmt.y;
    let ditherStr = _uniforms.colorMgmt.z;
  
    color = ditherColor(fragPositionPx, color, ditherStr);
    color = color * exposure;
    color = saturate(doACES_Tonemapping(color));
    color = doGamma(color, gamma);
  }

  return vec4(color.xyz, 1.0);
}

`;
