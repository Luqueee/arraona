import type { GPUOriginalMesh } from '../scene/GPUOriginalMesh.ts';
import { VERTEX_ATTRIBUTE_POSITION } from '../scene/GPUOriginalMesh.ts';

// Arraona's July sky at 14:00 solar time. The OBJ is in world metres.
export const SUN = /* wgsl */ `
const sunDir = vec3f(-0.465209, 0.846116, 0.260132);
const skyEnergy = vec3f(0.759695, 1.12049, 1.908811);
const sunEnergy = 6.5 * vec3f(0.935106, 0.857562, 0.712807);
fn sunClip(p: vec3f) -> vec4f {
  let right = normalize(cross(vec3f(0,1,0),sunDir));
  let up = cross(sunDir,right);
  let q = p - vec3f(-12,10,-7);
  return vec4f(dot(right,q)/160.0,dot(up,q)/144.0,0.5-dot(sunDir,q)/320.0,1);
}
`;

export const CITY_LIGHT = /* wgsl */ `
${SUN}
@group(0) @binding(10) var sunDepth: texture_depth_2d;
@group(0) @binding(11) var sunFilter: sampler_comparison;

 fn visibility(p: vec3f, n: vec3f) -> f32 {
   let projected = sunClip(p + n * 0.035);
   let uv = projected.xy * vec2f(0.5,-0.5) + 0.5;
   if (any(uv <= vec2f(0.0)) || any(uv >= vec2f(1.0)) || projected.z <= 0.0 || projected.z >= 1.0) { return 1.0; }
   let size = vec2i(textureDimensions(sunDepth));
   let texel = 1.0 / vec2f(size);
   let receiver = projected.z - 0.00012;
   var blocker = 0.0;
   var blockers = 0.0;
   for (var i = 0; i < 8; i++) {
     let a = f32(i) * 2.399963;
     let offset = vec2f(cos(a),sin(a)) * sqrt((f32(i)+0.5)/8.0) * 7.0;
     let coord = clamp(vec2i((uv + offset * texel) * vec2f(size)), vec2i(0), size - 1);
     let z = textureLoad(sunDepth,coord,0);
     if (z < receiver) { blocker += z; blockers += 1.0; }
   }
   if (blockers == 0.0) { return 1.0; }
   // Convert separation in the 320m light-space depth range to sun penumbra.
   let radius = clamp((receiver - blocker / blockers) * 0.00465 * f32(size.x), 1.0, 12.0);
   var sum = 0.0;
   for (var i = 0; i < 8; i++) {
     let t = f32(i) * 2.399963;
     let offset = vec2f(cos(t),sin(t)) * sqrt((f32(i)+0.5)/8.0) * radius;
     sum += textureSampleCompareLevel(sunDepth,sunFilter,uv+offset*texel,receiver);
   }
   return sum * 0.125;
 }

fn cityLightingRoughness(base: vec3f, p: vec3f, n: vec3f, eye: vec3f, roughness: f32) -> vec3f {
  let incidence = max(dot(n,sunDir),0.0);
  var direct = vec3f(0);
  if (incidence > 0.0) { direct = sunEnergy * incidence * visibility(p,n); }
  let bounce = (skyEnergy*0.5 + sunEnergy*0.45*sunDir.y) * vec3f(0.2,0.185,0.165);
  let diffuse = mix(bounce,skyEnergy,0.5+0.5*n.y);
   let v = normalize(eye-p);
   let h = normalize(v+sunDir);
   let nv = max(dot(n,v),0.001);
   let nh = max(dot(n,h),0.0);
   let vh = max(dot(v,h),0.0);
   let alpha2 = pow(clamp(roughness,0.08,1.0),4.0);
   let d = alpha2 / (3.141593 * pow(nh*nh*(alpha2-1.0)+1.0,2.0));
   let k = pow(roughness+1.0,2.0)/8.0;
   let g = nv/(nv*(1.0-k)+k) * incidence/(incidence*(1.0-k)+k);
   let f = 0.04 + 0.96*pow(1.0-vh,5.0);
   let specular = d*g*f / max(4.0*nv*incidence,0.001);
   let lit = base*(direct*(1.0-f)+diffuse) / 3.141593 + direct*specular;
  return lit;
}

fn cityLighting(base: vec3f, p: vec3f, n: vec3f, eye: vec3f) -> vec3f {
  return cityLightingRoughness(base,p,n,eye,0.72);
}
`;

// One full-resolution caster pass per static mesh, shared by both visibility paths.
 // ambientCG Asphalt033, CC0 1.0, surface photogrammetry:
 // https://ambientcg.com/view?id=Asphalt033
 const roadTextures = new WeakMap<GPUDevice, GPUTextureView>();
 export function roadPbrView(device: GPUDevice): GPUTextureView {
   const cached = roadTextures.get(device);
   if (cached) return cached;
   const texture = device.createTexture({
     size: [1024, 1024, 9], format: 'rgba8unorm',
     usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT,
   });
   const view = texture.createView({dimension: '2d-array'});
   roadTextures.set(device, view);
   const maps = ['Color', 'NormalGL', 'Roughness', 'AmbientOcclusion'];
   void Promise.all(maps.map(async (name) => {
     const response = await fetch(`/models/asphalt033/Asphalt033_1K-JPG_${name}.jpg`);
     if (!response.ok) throw new Error(`Failed to load asphalt ${name}: ${response.status}`);
     return createImageBitmap(await response.blob(), {colorSpaceConversion: 'none'});
   })).then(bitmaps => {
     bitmaps.forEach((bitmap, layer) => {
       device.queue.copyExternalImageToTexture({source: bitmap}, {texture, origin: [0, 0, layer]}, [bitmap.width, bitmap.height]);
       bitmap.close();
     });
   }).catch(error => console.error('Asphalt texture loading failed', error));
   // Layers 4-8 hold the wall normal maps for atlas layers 10-14 (ambientCG, CC0 1.0).
   const walls = ['Plaster001', 'PaintedPlaster017', 'Bricks059', 'Bricks059', 'Concrete034'];
   void Promise.all(walls.map(async (id, index) => {
     const response = await fetch(`/models/walls/${id}.jpg`);
     if (!response.ok) throw new Error(`Failed to load wall normals ${id}: ${response.status}`);
     const bitmap = await createImageBitmap(await response.blob(), {colorSpaceConversion: 'none'});
     device.queue.copyExternalImageToTexture({source: bitmap}, {texture, origin: [0, 0, 4 + index]}, [bitmap.width, bitmap.height]);
     bitmap.close();
   })).catch(error => console.error('Wall normal loading failed', error));
   return view;
 }
 
export const detailShadow = new WeakMap<GPUDevice,(pass:GPURenderPassEncoder)=>void>();
export const casters = new WeakMap<GPUDevice, {buffer: GPUBuffer; indexOffset: number; opaque: number}>();
const maps = new WeakMap<GPUOriginalMesh, GPUBindGroupEntry[]>();
export function sunBindings(device: GPUDevice, mesh: GPUOriginalMesh) {
  const cached = maps.get(mesh);
  if (cached) return cached;
  const texture = device.createTexture({
    label: 'Calderon sun', size: [4096,4096], format: 'depth32float',
    usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
  });
  const view = texture.createView();
  const module = device.createShaderModule({code: SUN + `
    @vertex fn shadowVertex(@location(0) position: vec3f) -> @builtin(position) vec4f {
      return sunClip(position);
    }`});
  const pipeline = device.createRenderPipeline({
    layout: 'auto', vertex: {module, entryPoint: 'shadowVertex', buffers: [VERTEX_ATTRIBUTE_POSITION]},
    depthStencil: {format: 'depth32float', depthCompare: 'less', depthWriteEnabled: true,
      depthBiasSlopeScale: 1.8, depthBias: 2},
  });
  const encoder = device.createCommandEncoder();
  const pass = encoder.beginRenderPass({colorAttachments: [], depthStencilAttachment: {
    view, depthLoadOp: 'clear', depthClearValue: 1, depthStoreOp: 'store',
  }});
  pass.setPipeline(pipeline);
  pass.setVertexBuffer(0,mesh.vertexBuffer);
  pass.setIndexBuffer(mesh.indexBuffer,'uint32');
  pass.drawIndexed(mesh.triangleCount * 3);
  const car = casters.get(device);
  if (car) {
    pass.setPipeline(device.createRenderPipeline({
      layout: 'auto', vertex: {module, entryPoint: 'shadowVertex', buffers: [{...VERTEX_ATTRIBUTE_POSITION,arrayStride:44}]},
      depthStencil: {format:'depth32float',depthCompare:'less',depthWriteEnabled:true,depthBiasSlopeScale:1.8},
    }));
    pass.setVertexBuffer(0,car.buffer,8,car.indexOffset-8);
    pass.setIndexBuffer(car.buffer,'uint32',car.indexOffset);
    pass.drawIndexed(car.opaque);
  }
  detailShadow.get(device)?.(pass);
  pass.end();
  device.queue.submit([encoder.finish()]);
  const entries = [
    {binding: 10, resource: view},
    {binding: 11, resource: device.createSampler({compare:'less-equal',minFilter:'linear',magFilter:'linear'})},
  ];
  maps.set(mesh,entries);
  return entries;
}
