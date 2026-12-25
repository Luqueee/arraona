import { SHADER_CODE } from './rasterizeHwPass.wgsl.ts';
import { FULLSCREEN_TRIANGLE_POSITION } from '../_shaderSnippets/fullscreenTriangle.wgsl.ts';

// The visibility rasterizer emits only the instance, meshlet and triangle IDs.
export const VISIBILITY_SHADER = () => {
  const source = SHADER_CODE();
  const header = source.slice(0, source.indexOf('struct VertexOutput'));
  return `${header}
struct VisibilityVertex {
  @builtin(position) position: vec4f,
  @location(0) @interpolate(flat) instance: u32,
  @location(1) @interpolate(flat) meshlet: u32,
  @location(2) @interpolate(flat) triangle: u32,
};
@vertex fn vs(@builtin(vertex_index) vertex: u32, @builtin(instance_index) instance: u32) -> VisibilityVertex {
  let draw = _getMeshletHardwareDraw(instance);
  let meshlet = _meshlets[draw.y];
  var out: VisibilityVertex;
  out.instance = draw.x;
  out.meshlet = draw.y;
  out.triangle = vertex / 3u;
  if (vertex >= meshlet.triangleCount * 3u) {
    out.position = vec4f(9999999.0, 9999999.0, 9999999.0, 1.0);
  } else {
    let index = _indexBuffer[meshlet.firstIndexOffset + vertex];
    out.position = _uniforms.vpMatrix * _getInstanceTransform(draw.x) * _getVertexPosition(index);
  }
  return out;
}
@fragment fn fs(v: VisibilityVertex) -> @location(0) vec4u {
  return vec4u(v.instance, v.meshlet, v.triangle, 1u);
}`;
};

// Reconstruct perspective-correct attributes from the visible triangle, then use
// the same material and debug shading as the forward hardware path.
export const VISIBILITY_RESOLVE_SHADER = () => {
  const source = SHADER_CODE();
  const header = source.slice(0, source.indexOf('const OUT_OF_SIGHT'));
  const fragment = source.slice(source.indexOf('@fragment\nfn main_fs'))
    .replace('@fragment\nfn main_fs(fragIn: VertexOutput) -> @location(0) vec4<f32>',
      'fn shade(fragIn: VertexOutput) -> vec4<f32>');
  return `${header}
${FULLSCREEN_TRIANGLE_POSITION}
@group(0) @binding(13) var visible: texture_2d<u32>;
@vertex fn resolve_vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  return getFullscreenTrianglePosition(i);
}
${fragment}
fn cross2(a: vec2f, b: vec2f) -> f32 { return a.x*b.y-a.y*b.x; }
struct ResolveOutput {
  @location(0) color: vec4f,
  @location(1) reflection: f32,
};
@fragment fn resolve_fs(@builtin(position) pixel: vec4f) -> ResolveOutput {
  let id = textureLoad(visible, vec2i(pixel.xy), 0);
  if (id.w == 0u) { discard; }
  let meshlet = _meshlets[id.y];
  let first = meshlet.firstIndexOffset + id.z * 3u;
  let indices = vec3u(_indexBuffer[first], _indexBuffer[first+1u], _indexBuffer[first+2u]);
  let model = _getInstanceTransform(id.x);
  let p0 = model * _getVertexPosition(indices.x);
  let p1 = model * _getVertexPosition(indices.y);
  let p2 = model * _getVertexPosition(indices.z);
  let c0 = _uniforms.vpMatrix * p0;
  let c1 = _uniforms.vpMatrix * p1;
  let c2 = _uniforms.vpMatrix * p2;
  let q0 = c0.xy / c0.w;
  let q1 = c1.xy / c1.w;
  let q2 = c2.xy / c2.w;
  let q = pixel.xy / _uniforms.viewport.xy * vec2f(2.0,-2.0) + vec2f(-1.0,1.0);
  let area = cross2(q1-q0,q2-q0);
  let b1 = cross2(q-q0,q2-q0) / area;
  let b2 = cross2(q1-q0,q-q0) / area;
  var weights = vec3f(1.0-b1-b2,b1,b2) / vec3f(c0.w,c1.w,c2.w);
  weights /= weights.x+weights.y+weights.z;
  var v: VertexOutput;
  v.position = pixel;
  v.positionWS = p0*weights.x+p1*weights.y+p2*weights.z;
  v.normalWS = transformNormalToWorldSpace(model, _getVertexNormal(indices.x)*weights.x + _getVertexNormal(indices.y)*weights.y + _getVertexNormal(indices.z)*weights.z);
  v.uv = _getVertexUV(indices.x)*weights.x + _getVertexUV(indices.y)*weights.y + _getVertexUV(indices.z)*weights.z;
  v.instanceIdx = id.x;
  v.meshletId = id.y;
  v.triangleIdx = id.z*3u;
  return ResolveOutput(shade(v), reflectionMask(_diffuseTexture, v.uv));
}`;
};
