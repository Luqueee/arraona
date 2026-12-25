// Prefilter each HDR street capture once using GGX importance sampling.
export function createVallesaProbes(device: GPUDevice, hdr: ArrayBuffer): GPUTexture {
  const size = 512;
  const levels = 10;
  const source = device.createTexture({size: [size, size, 6], format: 'rgba16float',
    usage: GPUTextureUsage.COPY_DST | GPUTextureUsage.TEXTURE_BINDING});
  device.queue.writeTexture({texture: source}, hdr, {bytesPerRow: size * 8, rowsPerImage: size}, [size, size, 6]);
  const filtered = device.createTexture({size: [size, size, 6], mipLevelCount: levels, format: 'rgba16float',
    usage: GPUTextureUsage.COPY_DST | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.STORAGE_BINDING});
  device.queue.writeTexture({texture: filtered}, hdr, {bytesPerRow: size * 8, rowsPerImage: size}, [size, size, 6]);
  const module = device.createShaderModule({code: /* wgsl */ `
    @group(0) @binding(0) var source: texture_cube<f32>;
    @group(0) @binding(1) var sourceSampler: sampler;
    @group(0) @binding(2) var output: texture_storage_2d_array<rgba16float, write>;
    @group(0) @binding(3) var<uniform> roughness: f32;
    const PI = 3.14159265359;
    fn radicalInverse(i: u32) -> f32 {
      var b = (i << 16u) | (i >> 16u);
      b = ((b & 0x55555555u) << 1u) | ((b & 0xaaaaaaaau) >> 1u);
      b = ((b & 0x33333333u) << 2u) | ((b & 0xccccccccu) >> 2u);
      b = ((b & 0x0f0f0f0fu) << 4u) | ((b & 0xf0f0f0f0u) >> 4u);
      b = ((b & 0x00ff00ffu) << 8u) | ((b & 0xff00ff00u) >> 8u);
      return f32(b) * 2.3283064365386963e-10;
    }
    fn faceDirection(face: u32, uv: vec2f) -> vec3f {
      switch face {
        case 0u: { return normalize(vec3f(1, -uv.y, -uv.x)); }
        case 1u: { return normalize(vec3f(-1, -uv.y, uv.x)); }
        case 2u: { return normalize(vec3f(uv.x, 1, uv.y)); }
        case 3u: { return normalize(vec3f(uv.x, -1, -uv.y)); }
        case 4u: { return normalize(vec3f(uv.x, -uv.y, 1)); }
        default: { return normalize(vec3f(-uv.x, -uv.y, -1)); }
      }
    }
    @compute @workgroup_size(8, 8, 1) fn main(@builtin(global_invocation_id) id: vec3u) {
      let dims = textureDimensions(output);
      if (id.x >= dims.x || id.y >= dims.y || id.z >= 6u) { return; }
      let n = faceDirection(id.z, (vec2f(id.xy) + 0.5) / vec2f(dims) * 2.0 - 1.0);
      let up = select(vec3f(0, 0, 1), vec3f(1, 0, 0), abs(n.z) > 0.999);
      let tangent = normalize(cross(up, n));
      let bitangent = cross(n, tangent);
      let a = roughness * roughness;
      var sum = vec3f(0);
      var weight = 0.0;
      for (var i = 0u; i < 32u; i++) {
        let xi = vec2f((f32(i) + 0.5) / 32.0, radicalInverse(i));
        let phi = 2.0 * PI * xi.x;
        let cosTheta = sqrt((1.0 - xi.y) / (1.0 + (a * a - 1.0) * xi.y));
        let sinTheta = sqrt(max(0.0, 1.0 - cosTheta * cosTheta));
        let h = tangent * (cos(phi) * sinTheta) + bitangent * (sin(phi) * sinTheta) + n * cosTheta;
        let l = 2.0 * dot(n, h) * h - n;
        let ndl = max(dot(n, l), 0.0);
        if (ndl > 0.0) { sum += textureSampleLevel(source, sourceSampler, l, 0.0).rgb * ndl; weight += ndl; }
      }
      textureStore(output, vec2i(id.xy), i32(id.z), vec4f(sum / max(weight, 0.0001), 1));
    }`});
  const pipeline = device.createComputePipeline({layout: 'auto', compute: {module, entryPoint: 'main'}});
  const sampler = device.createSampler({magFilter: 'linear', minFilter: 'linear'});
  const encoder = device.createCommandEncoder();
  for (let mip = 1; mip < levels; mip++) {
    const uniform = device.createBuffer({size: 4, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST});
    device.queue.writeBuffer(uniform, 0, new Float32Array([mip / (levels - 1)]));
    const group = device.createBindGroup({layout: pipeline.getBindGroupLayout(0), entries: [
      {binding: 0, resource: source.createView({dimension: 'cube'})}, {binding: 1, resource: sampler},
      {binding: 2, resource: filtered.createView({dimension: '2d-array', baseMipLevel: mip, mipLevelCount: 1})},
      {binding: 3, resource: {buffer: uniform}},
    ]});
    const pass = encoder.beginComputePass();
    pass.setPipeline(pipeline); pass.setBindGroup(0, group);
    pass.dispatchWorkgroups(Math.ceil((size >> mip) / 8), Math.ceil((size >> mip) / 8), 6);
    pass.end();
  }
  device.queue.submit([encoder.finish()]);
  device.queue.onSubmittedWorkDone().then(() => source.destroy());
  return filtered;
}
