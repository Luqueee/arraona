import { DEPTH_FORMAT, HDR_RENDER_TEX_FORMAT } from '../constants.ts';
import type { PassCtx } from './passCtx.ts';
import { RenderUniformsBuffer } from './renderUniformsBuffer.ts';
import { CITY_LIGHT, sunBindings, casters } from './city-sun.ts';
import { createVallesaProbes } from './vallesa-probes.ts';

const shader = /* wgsl */ `
${RenderUniformsBuffer.SHADER_SNIPPET(0)}
${CITY_LIGHT}
@group(0) @binding(1) var laneProbe: texture_cube<f32>;
@group(0) @binding(2) var linearFilter: sampler;
@group(0) @binding(3) var calderonProbe: texture_cube<f32>;
@group(0) @binding(4) var avenueProbe: texture_cube<f32>;
struct Surface {
  @builtin(position) clip: vec4f,
  @location(0) p: vec3f,
  @location(1) n: vec3f,
  @location(2) tint: vec4f,
  @location(3) metal: f32,
}
@vertex fn vertex(@location(0) p:vec3f,@location(1) n:vec3f,@location(2) tint:vec4f,@location(3) metal:f32) -> Surface {
  return Surface(_uniforms.vpMatrix*vec4f(p,1),p,n,tint,metal);
}
const PI = 3.14159265359;
fn fresnelSchlick(f0: vec3f, cosine: f32) -> vec3f {
  return f0 + (1.0-f0)*pow(1.0-clamp(cosine,0.0,1.0),5.0);
}
fn ggx(n: vec3f, v: vec3f, l: vec3f, rough: f32, f0: vec3f) -> vec3f {
  let h = normalize(v+l);
  let nv = max(dot(n,v),0.001);
  let nl = max(dot(n,l),0.0);
  let nh = max(dot(n,h),0.0);
  let a = rough*rough;
  let a2 = a*a;
  let d = a2/(PI*pow(nh*nh*(a2-1.0)+1.0,2.0));
  let gv = 2.0*nv/(nv+sqrt(a2+(1.0-a2)*nv*nv));
  let gl = 2.0*nl/max(nl+sqrt(a2+(1.0-a2)*nl*nl),0.001);
  return fresnelSchlick(f0,max(dot(v,h),0.0))*d*gv*gl/(4.0*nv);
}
// Intersect the street's oriented bounding box, then project from each capture.
fn probeDirection(p: vec3f, ray: vec3f, center: vec3f) -> vec3f {
  let origin = vec3f(-17.05,0.26,-0.14);
  let lateral = vec3f(0.346,0,0.938);
  let along = vec3f(0.938,0,-0.346);
  let rel = p-origin;
  let q = vec3f(dot(rel,along),rel.y,dot(rel,lateral));
  let d = vec3f(dot(ray,along),ray.y,dot(ray,lateral));
  let safe = select(d,select(vec3f(-0.0001),vec3f(0.0001),d>=vec3f(0)),abs(d)<vec3f(0.0001));
  let lo = vec3f(-45,0,-11.2);
  let hi = vec3f(45,28,2.0);
  let far = max((lo-q)/safe,(hi-q)/safe);
  let t = max(0.0,min(far.x,min(far.y,far.z)));
  return normalize(p+ray*t-center);
}
fn environment(p: vec3f, ray: vec3f, rough: f32) -> vec3f {
  let lane = vec3f(-17.05,1.52,-0.14);
  let calderon = vec3f(-18.15,1.52,-3.13);
  let avenue = vec3f(-19.25,1.68,-6.12);
  let w = 1.0 / (vec3f(dot(p-lane,p-lane),dot(p-calderon,p-calderon),dot(p-avenue,p-avenue))+1.0);
  let weights = w / (w.x+w.y+w.z);
  let lod = rough*9.0;
  return textureSampleLevel(laneProbe,linearFilter,probeDirection(p,ray,lane),lod).rgb*weights.x
    + textureSampleLevel(calderonProbe,linearFilter,probeDirection(p,ray,calderon),lod).rgb*weights.y
    + textureSampleLevel(avenueProbe,linearFilter,probeDirection(p,ray,avenue),lod).rgb*weights.z;
}
// Car-local position: x to the right, y up from the road, z towards the rear.
fn carLocal(p: vec3f) -> vec3f {
  let azimuth = atan2(-0.465209, 0.260132);
  let sx = sin(azimuth);
  let sz = cos(azimuth);
  let d = p-vec3f(-17.05,0.262,-0.14);
  return vec3f(-sz*d.x+sx*d.z, d.y, -sx*d.x-sz*d.z);
}
fn inCabin(local: vec3f) -> bool {
  return abs(local.x)<0.86 && local.y>0.25 && local.y<1.48 && local.z>-1.1 && local.z<1.35;
}
// Trim seen from the driver's seat receives only the light entering the windows.
fn cabinShade(s: Surface, n: vec3f, local: vec3f) -> vec3f {
  let lit = cityLighting(s.tint.rgb,s.p,n,_uniforms.cameraPosition.xyz);
  let height = mix(0.22,0.72,smoothstep(0.45,1.12,local.y));
  let skyFacing = 0.7+0.45*max(n.y,0.0);
  let grain = fract(sin(dot(floor(s.p*420.0),vec3f(17.27,29.3,61.1)))*43758.54);
  return lit*height*skyFacing*(0.93+0.14*grain);
}
fn surface(s: Surface, glass: bool) -> vec4f {
  let v = normalize(_uniforms.cameraPosition.xyz-s.p);
  let facing = normalize(s.n);
  // Panes and trim are double sided: light the side the viewer is looking at.
  let n = select(-facing,facing,dot(facing,v)>=0.0);
  let nv = max(dot(n,v),0.001);
  if (inCabin(carLocal(_uniforms.cameraPosition.xyz))) {
    // From the seat the glass is all but clear, with no mirrored street probes.
    if (glass) { return vec4f(s.tint.rgb*0.004,0.05); }
    let local = carLocal(s.p);
    if (abs(local.x)<0.17 && local.y>1.1 && local.y<1.36 && local.z<-0.2 && local.z>-0.85 && carLocal(s.p+n).z-local.z>0.8) {
      return vec4f(environment(s.p,reflect(-v,n),0.07)*0.6,1.0);
    }
    if (inCabin(local)) { return vec4f(cabinShade(s,n,local),1.0); }
  }
  let ray = reflect(-v,n);
  let rough = clamp(s.tint.a,0.07,1.0);
  let shadow = visibility(s.p,n);
  let f = fresnelSchlick(select(mix(vec3f(0.04),s.tint.rgb,s.metal),vec3f(0.04),glass),nv);
  let env = environment(s.p,ray,rough);
  if (glass) {
    // Beer-Lambert absorption through a thin tinted windshield, with a longer
    // optical path at grazing angles. Output is premultiplied for the blend.
    let transmission = exp(-max(vec3f(0.04),vec3f(1.0)-s.tint.rgb)*0.16/max(nv,0.15));
    // Automotive glass darkens the cabin; the sun stays a tight highlight.
    let opacity = clamp(1.0-dot(transmission,vec3f(0.2126,0.7152,0.0722))*(1.0-f.r)*0.6,0.0,1.0);
    let reflection = env*f*0.8 + sunEnergy*shadow*ggx(n,v,sunDir,0.07,vec3f(0.04))*0.35;
    return vec4f(reflection + s.tint.rgb*(vec3f(1)-transmission)*0.02,opacity);
  }
  let base = cityLighting(s.tint.rgb,s.p,n,_uniforms.cameraPosition.xyz);
  let metallic = clamp(s.metal,0.0,1.0);
  let coatWeight = select(0.0,1.0,metallic>0.6 && rough<0.3);
  let coatF = fresnelSchlick(vec3f(0.04),nv);
  let substrate = base*(1.0-metallic)*(vec3f(1)-f)
    + env*f + sunEnergy*shadow*ggx(n,v,sunDir,rough,mix(vec3f(0.04),s.tint.rgb,metallic));
  // Fine metallic flakes form a broader coloured lobe beneath clear coat.
  // Fade individual flake clusters into the average lobe below pixel size.
  let grain = fract(sin(dot(floor(s.p*480.0),vec3f(17.27,29.3,61.1)))*43758.54);
  let detail = 1.0-smoothstep(0.001,0.004,distance(s.p,_uniforms.cameraPosition.xyz)/_uniforms.viewport.y);
  let flakeRough = max(rough,0.22+(grain-0.5)*0.07*detail);
  let flake = environment(s.p,ray,flakeRough)*s.tint.rgb*0.12
    + sunEnergy*shadow*ggx(n,v,sunDir,flakeRough,s.tint.rgb*0.12);
  let coat = environment(s.p,ray,0.07)*coatF
    + sunEnergy*shadow*ggx(n,v,sunDir,0.09,vec3f(0.04));
  return vec4f(substrate*(vec3f(1)-coatWeight*coatF)+coatWeight*(flake+coat),1);
}
struct FragmentOutput {
  @location(0) color: vec4f,
  @location(1) reflectionMask: f32,
}
@fragment fn paint(s:Surface)->FragmentOutput {return FragmentOutput(surface(s,false),0.0);}
@fragment fn glassPane(s:Surface)->FragmentOutput {
  let inside = inCabin(carLocal(_uniforms.cameraPosition.xyz));
  return FragmentOutput(surface(s,true),select(1.0,0.0,inside));
}
`;

async function bytes(name: string) {
  const res = await fetch('/models/'+name);
  if (!res.ok) throw new Error(`Failed to load ${name}: ${res.status}`);
  return res.arrayBuffer();
}

export async function loadVallesa(device: GPUDevice) {
  const [data, lane, calderon, avenue] = await Promise.all([
    bytes('vallesa.bin'),bytes('lane.hdrbin'),bytes('calderon.hdrbin'),bytes('avenue.hdrbin'),
  ]);
  const [length,opaque] = new Uint32Array(data,0,2);
  const vertices = new Float32Array(data,8,length);
  const indices = new Uint32Array(data,8+length*4);
  const azimuth = Math.atan2(-0.465209, 0.260132);
  const sx = Math.sin(azimuth), sz = Math.cos(azimuth);
  // Transform the parked car once, including its four wheel instances.
  for(let i=0;i<length;i+=11) {
    for(const j of [i,i+3]) {
      const x=vertices[j], y=vertices[j+1], z=vertices[j+2];
      const up=0.013*x+0.999784*y+0.0162*z;
      const right=x-0.013*y;
      const back=z-0.0162*y;
      vertices[j]=-sz*right-sx*back;
      vertices[j+1]=up;
      vertices[j+2]=sx*right-sz*back;
    }
    vertices[i]-=17.05; vertices[i+1]+=0.262; vertices[i+2]-=0.14;
  }
  const buffer = device.createBuffer({size:data.byteLength,usage:GPUBufferUsage.VERTEX|GPUBufferUsage.INDEX|GPUBufferUsage.COPY_DST});
  device.queue.writeBuffer(buffer,0,data);
  const cubes = [lane,calderon,avenue].map(hdr=>createVallesaProbes(device,hdr));
  const module = device.createShaderModule({code:shader});
  const blend: GPUBlendComponent = {srcFactor:'one',dstFactor:'one-minus-src-alpha'};
  const pipeline = (glass:boolean) => device.createRenderPipeline({layout:'auto',
    vertex:{module,entryPoint:'vertex',buffers:[{arrayStride:44,attributes:[
      {shaderLocation:0,offset:0,format:'float32x3'}, {shaderLocation:1,offset:12,format:'float32x3'},
      {shaderLocation:2,offset:24,format:'float32x4'}, {shaderLocation:3,offset:40,format:'float32'}]}]},
    fragment:{module,entryPoint:glass?'glassPane':'paint',targets:[{format:HDR_RENDER_TEX_FORMAT,blend:glass?{color:blend,alpha:blend}:undefined},{format:'r8unorm'}]},
    primitive:{cullMode:'none'},depthStencil:{format:DEPTH_FORMAT,depthCompare:'less',depthWriteEnabled:!glass}});
  const pipelines = [pipeline(false),pipeline(true)];
  let groups: GPUBindGroup[];
  const count = indices.length;
  const indexOffset = indices.byteOffset;
  casters.set(device,{buffer,indexOffset,opaque});
  return (ctx:PassCtx) => {
    if (!groups) {
      const entries = [ctx.globalUniforms.createBindingDesc(0),{binding:1,resource:cubes[0].createView({dimension:'cube'})},
        {binding:2,resource:device.createSampler({minFilter:'linear',magFilter:'linear',mipmapFilter:'linear'})},
        {binding:3,resource:cubes[1].createView({dimension:'cube'})},
        {binding:4,resource:cubes[2].createView({dimension:'cube'})},...sunBindings(device,ctx.scene.naniteObjects[0].originalMesh)];
      groups = pipelines.map(p=>device.createBindGroup({layout:p.getBindGroupLayout(0),entries}));
    }
    const pass = ctx.cmdBuf.beginRenderPass({colorAttachments:[{view:ctx.hdrRenderTexture,loadOp:'load',storeOp:'store'},
      {view:ctx.reflectionMask!,loadOp:'load',storeOp:'store'}],
      depthStencilAttachment:{view:ctx.depthTexture,depthLoadOp:'load',depthStoreOp:'store'}});
    pass.setVertexBuffer(0,buffer,8,indexOffset-8);
    pass.setIndexBuffer(buffer,'uint32',indexOffset);
    for(let i=0;i<2;i++) {
      pass.setPipeline(pipelines[i]); pass.setBindGroup(0,groups[i]);
      pass.drawIndexed(i?count-opaque:opaque,1,i?opaque:0);
    }
    pass.end();
  };
}
