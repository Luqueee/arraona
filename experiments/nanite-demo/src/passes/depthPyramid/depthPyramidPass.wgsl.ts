export const SHADER_PARAMS = {
  workgroupSizeX: 8,
  workgroupSizeY: 8,
  bindings: {
    textureSrc: 0,
    textureDst: 1,
  },
};

///////////////////////////
/// SHADER CODE
/// Requires device feature 'float32-filterable'
/// https://www.youtube.com/watch?v=YCteLdYdZWQ&list=PL0JVLUVCkk-l7CWCn3-cdftR0oajugYvd&index=14
///////////////////////////
const c = SHADER_PARAMS;
const b = SHADER_PARAMS.bindings;

export const SHADER_CODE = () => /* wgsl */ `

@group(0) @binding(${b.textureSrc})
var _textureSrc: texture_2d<f32>;

@group(0) @binding(${b.textureDst})
var _textureDst: texture_storage_2d<r32float, write>;


@compute
@workgroup_size(${c.workgroupSizeX}, ${c.workgroupSizeY}, 1)
fn main(
  @builtin(global_invocation_id) global_id: vec3<u32>,
) {
  let index = global_id.xy;
  let dimSrc = vec2u(textureDimensions(_textureSrc, 0));

  let dimDst = textureDimensions(_textureDst);
  if (any(index >= dimDst)) { return; }
  // An odd-sized source can overlap three texels along either axis.
  let lo = index * dimSrc / dimDst;
  let hi = ((index + 1u) * dimSrc + dimDst - 1u) / dimDst;
  var depth = 0.0;
  for (var y = lo.y; y < hi.y; y++) {
    for (var x = lo.x; x < hi.x; x++) {
      depth = max(depth, textureLoad(_textureSrc, vec2u(x,y), 0).x);
    }
  }

  // write
  textureStore(_textureDst, index, vec4(depth));
}
`;
