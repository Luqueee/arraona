import { HalfFloatType, NearestFilter, RenderTarget, RGFormat, type Camera, type Texture } from "three";
import { passTexture, uv, wgslFn } from "three/tsl";
import { NodeUpdateType, type Node, type PassNode, type TextureNode, type WebGPURenderer } from "three/webgpu";

// View-space obscurance over a 1.6 m disc. The depth input is positive eye
// distance in metres. Adjacent pixels use the same spiral with a small phase
// offset so a wave reads nearby texels instead of 32 unrelated directions.
const obscurance = /* wgsl */ `
@group(0) @binding(0) var depthMap: texture_2d<f32>;
@group(0) @binding(1) var<uniform> pitch: f32;

@vertex fn vertex(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  return vec4f(f32((i << 1u) & 2u) * 2.0 - 1.0, f32(i & 2u) * 2.0 - 1.0, 0.0, 1.0);
}

@fragment fn fragment(@builtin(position) pos: vec4f) -> @location(0) vec2f {
  let size = vec2f(textureDimensions(depthMap));
  let pixel = vec2i(pos.xy);
  let z = textureLoad(depthMap, pixel, 0).r;
  // Beyond one pixel even the nearest distinct texel is outside the sampling disc.
  if (z <= 0.6 || pitch * z >= 1.6) { return vec2f(1.0, z); }
  let ray = vec3f((pos.xy - 0.5 * size) * pitch, 1.0);
  let left = z - textureLoad(depthMap, pixel - vec2i(1,0), 0).r;
  let right = textureLoad(depthMap, pixel + vec2i(1,0), 0).r - z;
  let up = z - textureLoad(depthMap, pixel - vec2i(0,1), 0).r;
  let down = textureLoad(depthMap, pixel + vec2i(0,1), 0).r - z;
  // Use one-sided derivatives to avoid crossing a silhouette.
  let slope = vec2f(select(left, right, abs(right) < abs(left)), select(up, down, abs(down) < abs(up)));
  let n = normalize(vec3f(slope, -z * pitch - dot(slope, ray.xy)));
  let phase = fract(dot(vec2f(pixel), vec2f(0.25, 0.5)));
  let angle = phase * 0.54;
  var direction = vec2f(cos(angle), sin(angle));
  var sum = 0.0;
  let radius = 1.6 / (pitch * z);
  for (var i = 0; i < 16; i++) {
    let t = (f32(i) + 0.5 + phase * 0.5) / 16.0;
    let delta = round(direction * (1.0 + radius * t * t));
    let samplePixel = pixel + vec2i(delta);
    // WebGPU bounds-checks textureLoad; the validity mask below rejects off-screen samples.
    let other = textureLoad(depthMap, samplePixel, 0).r;
    let v = ray * (other - z) + vec3f(delta * (pitch * other), 0.0);
    let distance2 = dot(v, v);
    let cosine = max(0.0, dot(n, v) * inverseSqrt(distance2 + 0.0001) - 0.045);
    let weight = max(0.0, 1.0 - distance2 * (1.0 / 2.56));
    sum += select(0.0, cosine * weight, all(vec2u(samplePixel) < vec2u(size)));
    direction = mat2x2f(-0.737369, 0.675490, -0.675490, -0.737369) * direction;
  }
  return vec2f(max(0.0, 1.0 - sum * (2.25 / 16.0)), z);
}`;

// Resolve the four spiral phases without mixing foreground and background.
const denoise = wgslFn<[TextureNode, Node]>(`
fn denoiseAO(source: texture_2d<f32>, coord: vec2f) -> f32 {
  let size = vec2i(textureDimensions(source));
  let p = vec2i(coord * vec2f(size));
  let center = textureLoad(source, p, 0).rg;
  let tolerance = 0.025 + center.y * 0.006;
  var sum = 0.0;
  var total = 0.0;
  for (var y = -1; y <= 1; y++) {
    for (var x = -1; x <= 1; x++) {
      let tap = textureLoad(source, clamp(p + vec2i(x,y), vec2i(0), size - 1), 0).rg;
      let weight = max(0.0, 1.0 - abs(tap.y - center.y) / tolerance);
      sum += tap.x * weight;
      total += weight;
    }
  }
  return sum / total;
}`);

// Only the two attachments cross the Three r187 boundary. No canvas acquisition,
// CPU readback or additional frame scheduler is needed.
interface TextureBackend {
  device: GPUDevice;
  get(texture: Texture): { texture: GPUTexture };
}

const pipelines = new WeakMap<GPUDevice, GPURenderPipeline>();

function pipelineFor(device: GPUDevice) {
  let pipeline = pipelines.get(device);
  if (!pipeline) {
    const module = device.createShaderModule({ label: "Spiral AO", code: obscurance });
    pipeline = device.createRenderPipeline({
      label: "Spiral AO",
      layout: "auto",
      vertex: { module, entryPoint: "vertex" },
      fragment: { module, entryPoint: "fragment", targets: [{ format: "rg16float" }] },
    });
    pipelines.set(device, pipeline);
  }
  return pipeline;
}

function createTarget() {
  const target = new RenderTarget(1, 1, {
    type: HalfFloatType,
    format: RGFormat,
    minFilter: NearestFilter,
    magFilter: NearestFilter,
    depthBuffer: false,
  });
  target.texture.name = "AmbientObscurance";
  return target;
}

function createBindings(device: GPUDevice, pipeline: GPURenderPipeline, input: GPUTexture, params: GPUBuffer) {
  return device.createBindGroup({
    layout: pipeline.getBindGroupLayout(0),
    entries: [
      { binding: 0, resource: input.createView() },
      { binding: 1, resource: { buffer: params } },
    ],
  });
}

function createObscurancePass(renderer: WebGPURenderer, depth: TextureNode, camera: Camera) {
  const backend = renderer.backend as unknown as TextureBackend;
  const { device } = backend;
  const pipeline = pipelineFor(device);
  const target = createTarget();
  // passTexture accepts an RTT dependency at runtime, but its types only list PassNode.
  const result = passTexture(depth as unknown as PassNode, target.texture);
  const pitch = new Float32Array(1);
  let params: GPUBuffer | undefined;
  let source: GPUTexture | undefined;
  let bindings: GPUBindGroup;
  const attachment: GPURenderPassColorAttachment = { view: null!, loadOp: "clear", storeOp: "store" };
  const descriptor: GPURenderPassDescriptor = { label: "Spiral AO", colorAttachments: [attachment] };
  result.updateBeforeType = NodeUpdateType.FRAME;
  result.updateBefore = () => {
    const input = backend.get(depth.value).texture;
    if (source !== input) {
      source = input;
      target.setSize(input.width, input.height);
      renderer.initRenderTarget(target);
      attachment.view = backend.get(target.texture).texture.createView();
      params ??= device.createBuffer({
        label: "AO pitch",
        size: 4,
        usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
      });
      bindings = createBindings(device, pipeline, input, params);
    }
    const value = Math.fround(2 / (input.height * camera.projectionMatrix.elements[5]));
    if (pitch[0] !== value) {
      pitch[0] = value;
      device.queue.writeBuffer(params!, 0, pitch);
    }
    const encoder = device.createCommandEncoder();
    const pass = encoder.beginRenderPass(descriptor);
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, bindings);
    pass.draw(3);
    pass.end();
    device.queue.submit([encoder.finish()]);
    return undefined;
  };
  return {
    result,
    dispose: () => {
      params?.destroy();
      target.dispose();
    },
  };
}

export function ambientObscurance(renderer: WebGPURenderer, depth: TextureNode, camera: Camera) {
  const pass = createObscurancePass(renderer, depth, camera);
  return { factor: denoise(pass.result, uv()) as Node<"float">, dispose: pass.dispose };
}
