import type { PassCtx } from './passCtx.ts';
import { RenderUniformsBuffer } from './renderUniformsBuffer.ts';
import { FULLSCREEN_TRIANGLE_POSITION } from './_shaderSnippets/fullscreenTriangle.wgsl.ts';
import { SUN } from './city-sun.ts';

export const filmOutputs = new WeakSet<GPUTextureView>();

const atmosphere = /* wgsl */ `
${FULLSCREEN_TRIANGLE_POSITION}
${RenderUniformsBuffer.SHADER_SNIPPET(0)}
${SUN}
@group(0) @binding(1) var source: texture_2d<f32>;
@group(0) @binding(2) var depthTex: texture_depth_2d;
@vertex fn vs(@builtin(vertex_index) i:u32)->@builtin(position) vec4f { return getFullscreenTrianglePosition(i); }
fn sky(ray:vec3f)->vec3f {
  let mu=clamp(dot(ray,sunDir),-1.0,1.0);
  let y=max(ray.y,0.015);
  let air=1.0/(y+0.15*pow(93.885-degrees(acos(y)),-1.253));
  let r=vec3f(5.804543,13.562911,30.265902)*1e-6;
  let m=vec3f(2.5e-6);
  let trans=exp(-(r*8400.0+m*1250.0)*air);
  let pr=0.0596831*(1.0+mu*mu);
  let pm=0.0286479/pow(max(1.64-1.6*mu,0.04),1.5);
  let scattered=20.0*(r*pr+m*pm)/(r+m)*(1.0-trans);
  return scattered + sunEnergy*10.0*smoothstep(0.99992,0.999985,mu)*trans;
}
fn cloudNoise(p:vec2f)->f32 {
  let i=floor(p); let f=fract(p); let s=f*f*(3.0-2.0*f);
  let h=vec4f(dot(i,vec2f(127.1,311.7)),dot(i+vec2f(1,0),vec2f(127.1,311.7)),dot(i+vec2f(0,1),vec2f(127.1,311.7)),dot(i+vec2f(1,1),vec2f(127.1,311.7)));
  let v=fract(sin(h)*43758.5453);
  return mix(mix(v.x,v.y,s.x),mix(v.z,v.w,s.x),s.y);
}
// Broken fair-weather cumulus on a flat layer above the city.
fn clouds(ray:vec3f,behind:vec3f)->vec3f {
  if(ray.y<=0.015){return behind;}
  var p=ray.xz/(ray.y+0.09)*1.35+vec2f(3.7,1.9);
  var density=0.0; var weight=0.55;
  for(var i=0;i<5;i++){density+=cloudNoise(p)*weight;p=p*2.07+vec2f(11.3,5.1);weight*=0.5;}
  let cover=smoothstep(0.52,0.78,density)*smoothstep(0.015,0.16,ray.y);
  let lit=behind*0.55+sunEnergy*0.15*(1.15-0.5*smoothstep(0.62,0.9,density));
  return mix(behind,lit,cover*0.9);
}
@fragment fn fs(@builtin(position) pos:vec4f)->@location(0) vec4f {
  let pixel=textureLoad(source,vec2i(pos.xy),0);
  let clip=pos.xy/_uniforms.viewport.xy*vec2f(2,-2)+vec2f(-1,1);
  let v=normalize(vec3f(clip/vec2f(_uniforms.projMatrix[0].x,_uniforms.projMatrix[1].y),-1));
  let ray=normalize((vec4f(v,0)*_uniforms.viewMatrix).xyz);
  let atmospheric=sky(ray);
  let z=textureLoad(depthTex,vec2i(pos.xy),0);
  if(z>=1.0){return vec4f(clouds(ray,atmospheric),0);}
  let h=_uniforms.vpMatrixInv*vec4f(clip,z,1);
  let distance=length(h.xyz/h.w-_uniforms.cameraPosition.xyz);
  let viewDepth=distance*max(-v.z,0.05);
  let falloff=clamp(0.035*ray.y*distance,-20.0,20.0);
  var integral=distance;
  if(abs(falloff)>0.001){integral=distance*(1.0-exp(-falloff))/falloff;}
  let optical=clamp(0.00055*exp(-0.035*max(_uniforms.cameraPosition.y,0.0))*integral,0.0,10.0);
  let trans=exp(-optical);
  let mu=dot(ray,sunDir);
  let phase=0.12+0.08/pow(max(1.64-1.6*mu,0.04),1.5);
  let fog=atmospheric*0.35+sunEnergy*phase*0.08;
  return vec4f(pixel.rgb*trans+fog*(1.0-trans),viewDepth);
}`;
const histogram = /* wgsl */ `
@group(0) @binding(0) var src:texture_2d<f32>;
@group(0) @binding(1) var<storage,read_write> bins:array<atomic<u32>,256>;
@compute @workgroup_size(8,8) fn main(@builtin(global_invocation_id) id:vec3u){
 let dims=textureDimensions(src); let p=id.xy*2u;
 if(any(p>=dims)){return;}
 let c=textureLoad(src,vec2i(p),0).rgb;
 let l=max(dot(c,vec3f(0.2126,0.7152,0.0722)),1e-6);
 let b=u32(clamp((log2(l)+12.0)*16.0,0.0,255.0));
 atomicAdd(&bins[b],1u);
}`;
const adaptation = /* wgsl */ `
@group(0) @binding(0) var<storage,read_write> bins:array<atomic<u32>,256>;
@group(0) @binding(1) var<storage,read_write> exposure:array<f32>;
@compute @workgroup_size(1) fn main(){
 var total=0u;
 for(var i=0u;i<256u;i++){total+=atomicLoad(&bins[i]);}
 // Meter the 50th-95th percentile band so a dark cabin cannot burn out the street.
 let low=f32(total)*0.5; let high=f32(total)*0.95;
 var seen=0.0; var used=0.0; var sum=0.0;
 for(var i=0u;i<256u;i++){
  let n=f32(atomicLoad(&bins[i]));
  let take=max(min(seen+n,high)-max(seen,low),0.0);
  seen+=n; used+=take; sum+=take*(f32(i)/16.0-12.0);
 }
 let desiredExposure=clamp(0.23/exp2(sum/max(used,1.0)),0.08,8.0);
 exposure[0]=mix(select(exposure[0],desiredExposure,exposure[0]<=0.0),desiredExposure,0.035);
}`;
const downsample = /* wgsl */ `
${FULLSCREEN_TRIANGLE_POSITION}
@group(0) @binding(0) var src:texture_2d<f32>;
@group(0) @binding(1) var linearSampler:sampler;
@vertex fn vs(@builtin(vertex_index) i:u32)->@builtin(position) vec4f{return getFullscreenTrianglePosition(i);}
@fragment fn fs(@builtin(position) p:vec4f)->@location(0) vec4f {
 let size=vec2f(textureDimensions(src)); let uv=p.xy*2.0/size; let t=1.0/size;
 let c=(textureSampleLevel(src,linearSampler,uv+vec2f(-0.5,-0.5)*t,0).rgb+
 textureSampleLevel(src,linearSampler,uv+vec2f(0.5,-0.5)*t,0).rgb+
 textureSampleLevel(src,linearSampler,uv+vec2f(-0.5,0.5)*t,0).rgb+
 textureSampleLevel(src,linearSampler,uv+vec2f(0.5,0.5)*t,0).rgb)*0.25;
 return vec4f(c,1);
}`;
const composite = /* wgsl */ `
${FULLSCREEN_TRIANGLE_POSITION}
@group(0) @binding(0) var src:texture_2d<f32>;
@group(0) @binding(1) var bloom0:texture_2d<f32>;
@group(0) @binding(2) var bloom1:texture_2d<f32>;
@group(0) @binding(3) var bloom2:texture_2d<f32>;
@group(0) @binding(4) var samp:sampler;
@group(0) @binding(5) var<storage,read> exposure:array<f32>;
@vertex fn vs(@builtin(vertex_index) i:u32)->@builtin(position) vec4f{return getFullscreenTrianglePosition(i);}
fn agx(c:vec3f)->vec3f {
 let inset=mat3x3f(vec3f(0.842479,0.042328,0.042375),vec3f(0.078433,0.878468,0.078433),vec3f(0.079223,0.079167,0.879142));
 let outset=mat3x3f(vec3f(1.196879,-0.052896,-0.052971),vec3f(-0.098020,1.151904,-0.098043),vec3f(-0.099029,-0.098961,1.151073));
 let x=clamp((log2(max(inset*c,vec3f(1e-10)))+12.47393)/16.5,vec3f(0),vec3f(1));
 let x2=x*x; let x4=x2*x2;
 let y=15.5*x4*x2-40.14*x4*x+31.96*x4-6.868*x2*x+0.4298*x2+0.1191*x-0.00232;
 return clamp(outset*y,vec3f(0),vec3f(1));
}
@fragment fn fs(@builtin(position) p:vec4f)->@location(0) vec4f {
 let pixel=textureLoad(src,vec2i(p.xy),0);let uv=p.xy/vec2f(textureDimensions(src));
 let b=(textureSampleLevel(bloom0,samp,uv,0).rgb+textureSampleLevel(bloom1,samp,uv,0).rgb+textureSampleLevel(bloom2,samp,uv,0).rgb)/3.0;
 let c=agx((pixel.rgb+max(b-vec3f(1.0),vec3f(0))*0.12)*exposure[0]);
 // The fitted AgX sigmoid already returns display values. This canvas is
 // unorm, not sRGB: applying another transfer curve washes out the shadows.
 let graded=clamp((c-0.45)*1.16+0.45,vec3f(0),vec3f(1));
 let grey=dot(graded,vec3f(0.2126,0.7152,0.0722));
 return vec4f(clamp(mix(vec3f(grey),graded,1.12),vec3f(0),vec3f(1)),pixel.a);
}`;

export class Film {
 private sky:GPURenderPipeline; private down:GPURenderPipeline; private composite:GPURenderPipeline;
 private histogram:GPUComputePipeline; private adapt:GPUComputePipeline;
 private bins:GPUBuffer; private exposure:GPUBuffer; private sampler:GPUSampler;
 private textures:GPUTexture[]=[]; private views:GPUTextureView[]=[];
 private atmosphereGroups = new WeakMap<GPUTextureView, GPUBindGroup>();
 private downGroups: GPUBindGroup[] = [];
 private inputGroups = new WeakMap<GPUTextureView, {histogram:GPUBindGroup;down:GPUBindGroup;composite:GPUBindGroup}>();
 private adaptGroup: GPUBindGroup;
 constructor(private device:GPUDevice){
  const render=(code:string)=>{const module=device.createShaderModule({code});return device.createRenderPipeline({layout:'auto',vertex:{module,entryPoint:'vs'},fragment:{module,entryPoint:'fs',targets:[{format:'rgba16float'}]}});};
  const compute=(code:string)=>device.createComputePipeline({layout:'auto',compute:{module:device.createShaderModule({code}),entryPoint:'main'}});
  this.sky=render(atmosphere);this.down=render(downsample);this.composite=render(composite);
  this.histogram=compute(histogram);this.adapt=compute(adaptation);
  this.bins=device.createBuffer({size:1024,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST});
  this.exposure=device.createBuffer({size:4,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST});
  this.sampler=device.createSampler({minFilter:'linear',magFilter:'linear'});
  this.adaptGroup=device.createBindGroup({layout:this.adapt.getBindGroupLayout(0),entries:[
   {binding:0,resource:{buffer:this.bins}},{binding:1,resource:{buffer:this.exposure}},
  ]});
 }
 reset(){
  this.textures.forEach(t=>t.destroy());
  this.textures=[];this.views=[];this.atmosphereGroups=new WeakMap();
  this.downGroups=[];this.inputGroups=new WeakMap();
  this.device.queue.writeBuffer(this.exposure,0,new Float32Array([0]));
 }
 private allocate(viewport:PassCtx['viewport']){
  if(this.textures.length) return;
  const scaled=(shift:number)=>[Math.max(1,viewport.width>>shift),Math.max(1,viewport.height>>shift)];
  // Sky and fog, three bloom levels and the final display image.
  this.textures=[0,1,2,3,0].map(shift=>this.device.createTexture({size:scaled(shift),format:'rgba16float',usage:GPUTextureUsage.RENDER_ATTACHMENT|GPUTextureUsage.TEXTURE_BINDING}));
  this.views=this.textures.map(t=>t.createView());filmOutputs.add(this.views[4]);
  this.downGroups=[2,3].map(i=>this.device.createBindGroup({layout:this.down.getBindGroupLayout(0),entries:[
   {binding:0,resource:this.views[i-1]},{binding:1,resource:this.sampler},
  ]}));
 }
 private render(cmdBuf:GPUCommandEncoder,pipeline:GPURenderPipeline,view:GPUTextureView,group:GPUBindGroup){
  const pass=cmdBuf.beginRenderPass({colorAttachments:[{view,loadOp:'clear',storeOp:'store'}]});
  pass.setPipeline(pipeline);pass.setBindGroup(0,group);pass.draw(3);pass.end();
 }
 // Runs before temporal resolve so that sky edges are antialiased too.
 atmosphere(ctx:PassCtx){
  this.allocate(ctx.viewport);
  let group=this.atmosphereGroups.get(ctx.hdrRenderTexture);
  if(!group){
   group=this.device.createBindGroup({layout:this.sky.getBindGroupLayout(0),entries:[
    ctx.globalUniforms.createBindingDesc(0),{binding:1,resource:ctx.hdrRenderTexture},{binding:2,resource:ctx.depthTexture},
    
   ]});
   this.atmosphereGroups.set(ctx.hdrRenderTexture,group);
  }
  this.render(ctx.cmdBuf,this.sky,this.views[0],group);
  ctx.hdrRenderTexture=this.views[0];
 }
 draw(ctx:PassCtx){
  const {device,cmdBuf,viewport}=ctx;
  const source=ctx.hdrRenderTexture;
  let groups=this.inputGroups.get(source);
  if(!groups){
   groups={
    histogram:device.createBindGroup({layout:this.histogram.getBindGroupLayout(0),entries:[
     {binding:0,resource:source},{binding:1,resource:{buffer:this.bins}},
    ]}),
    down:device.createBindGroup({layout:this.down.getBindGroupLayout(0),entries:[
     {binding:0,resource:source},{binding:1,resource:this.sampler},
    ]}),
    composite:device.createBindGroup({layout:this.composite.getBindGroupLayout(0),entries:[
     {binding:0,resource:source},{binding:1,resource:this.views[1]},
     {binding:2,resource:this.views[2]},{binding:3,resource:this.views[3]},
     {binding:4,resource:this.sampler},{binding:5,resource:{buffer:this.exposure}},
    ]}),
   };
   this.inputGroups.set(source,groups);
  }
  cmdBuf.clearBuffer(this.bins);
  const hist=cmdBuf.beginComputePass();
  hist.setPipeline(this.histogram);hist.setBindGroup(0,groups.histogram);
  hist.dispatchWorkgroups(Math.ceil(viewport.width/16),Math.ceil(viewport.height/16));hist.end();
  const adapt=cmdBuf.beginComputePass();
  adapt.setPipeline(this.adapt);adapt.setBindGroup(0,this.adaptGroup);adapt.dispatchWorkgroups(1);adapt.end();
  this.render(cmdBuf,this.down,this.views[1],groups.down);
  for(let i=2;i<=3;i++)this.render(cmdBuf,this.down,this.views[i],this.downGroups[i-2]);
  this.render(cmdBuf,this.composite,this.views[4],groups.composite);
  ctx.hdrRenderTexture=this.views[4];
 }
}
