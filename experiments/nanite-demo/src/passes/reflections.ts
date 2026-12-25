import type { PassCtx } from './passCtx.ts';
import { RenderUniformsBuffer } from './renderUniformsBuffer.ts';
import { FULLSCREEN_TRIANGLE_POSITION } from './_shaderSnippets/fullscreenTriangle.wgsl.ts';

const depthShader = /* wgsl */ `
@group(0) @binding(0) var src: texture_depth_2d;
@group(0) @binding(1) var dst: texture_storage_2d<r32float, write>;
@compute @workgroup_size(8,8) fn main(@builtin(global_invocation_id) id:vec3u) {
 let size=textureDimensions(dst); if(any(id.xy>=size)){return;}
 // Rays march at half resolution, so the finest pyramid level does too.
 let p=vec2i(id.xy)*2; let last=vec2i(textureDimensions(src))-1;
 var z=1.0; for(var k=0;k<4;k++){z=min(z,textureLoad(src,min(p+vec2i(k&1,k>>1),last),0));}
 textureStore(dst,id.xy,vec4f(z));
}`;
const reduceShader = /* wgsl */ `
@group(0) @binding(0) var src: texture_2d<f32>;
@group(0) @binding(1) var dst: texture_storage_2d<r32float, write>;
@compute @workgroup_size(8,8) fn main(@builtin(global_invocation_id) id:vec3u) {
 let size=textureDimensions(dst); if(any(id.xy>=size)){return;}
 let s=textureDimensions(src); let lo=id.xy*s/size; let hi=((id.xy+1u)*s+size-1u)/size;
 var z=1.0; for(var y=lo.y;y<hi.y;y++){for(var x=lo.x;x<hi.x;x++){z=min(z,textureLoad(src,vec2u(x,y),0).x);}}
 textureStore(dst,id.xy,vec4f(z));
}`;
const traceShader = /* wgsl */ `
${RenderUniformsBuffer.SHADER_SNIPPET(0)}
struct Node { lo:vec3f, first:u32, hi:vec3f, info:u32 }
struct Triangle { a:vec4f, b:vec4f, c:vec4f, v:vec4f }
@group(0) @binding(1) var depth: texture_depth_2d;
@group(0) @binding(2) var pyramid: texture_2d<f32>;
@group(0) @binding(3) var source: texture_2d<f32>;
@group(0) @binding(4) var mask: texture_2d<f32>;
@group(0) @binding(5) var outTex: texture_storage_2d<rgba16float,write>;
@group(0) @binding(6) var<storage,read> nodes:array<Node>;
@group(0) @binding(7) var<storage,read> triangles:array<Triangle>;
@group(0) @binding(8) var atlas:texture_2d<f32>;
@group(0) @binding(9) var linearSampler:sampler;
fn world(pixel:vec2f,z:f32)->vec3f {let h=_uniforms.vpMatrixInv*vec4f(pixel/_uniforms.viewport.xy*vec2f(2,-2)+vec2f(-1,1),z,1);return h.xyz/h.w;}
fn box(o:vec3f, inv:vec3f, lo:vec3f, hi:vec3f, limit:f32)->bool {
 let a=(lo-o)*inv;let b=(hi-o)*inv;let near=max(max(min(a.x,b.x),min(a.y,b.y)),min(a.z,b.z));
 let far=min(min(max(a.x,b.x),max(a.y,b.y)),max(a.z,b.z));return far>=max(near,0.0)&&near<limit;
}
fn trace(o:vec3f,d:vec3f)->vec4f {
 var stack:array<u32,32>;stack[0]=0u;var top=1u;var best=100.0;var uv=vec2f(0);var normal=vec3f(0);var found=false;
 let inv=1.0/select(d,vec3f(0.000001),abs(d)<vec3f(0.000001));
 loop {if(top==0u){break;} top--;let n=nodes[stack[top]];if(!box(o,inv,n.lo,n.hi,best)){continue;}
  if((n.info&0x80000000u)!=0u){if(top<30u){stack[top]=n.first;stack[top+1u]=n.info&0x7fffffffu;top+=2u;}continue;}
  for(var i=0u;i<n.info;i++){let t=triangles[n.first+i];let e1=t.b.xyz-t.a.xyz;let e2=t.c.xyz-t.a.xyz;let p=cross(d,e2);let det=dot(e1,p);if(abs(det)<0.000001){continue;}
   let v=o-t.a.xyz;let u=dot(v,p)/det;let q=cross(v,e1);let w=dot(d,q)/det;let distance=dot(e2,q)/det;
   if(u>=0.0&&w>=0.0&&u+w<=1.0&&distance>0.08&&distance<best){best=distance;uv=vec2f(t.a.w,t.v.x)*(1.0-u-w)+vec2f(t.b.w,t.v.y)*u+vec2f(t.c.w,t.v.z)*w;normal=normalize(cross(e1,e2));found=true;}
  }
 }
 if(!found){return vec4f(0);}
 let key=i32(floor(uv.x*8192.0));
 let base=textureLoad(atlas,vec2i(key%2048,3900+6*(key/2048)),0).rgb;
 let light=0.4+1.4*max(dot(normal,normalize(vec3f(-0.465,0.846,0.260))),0.0);
 return vec4f(base*light,1.0);
}
@compute @workgroup_size(8,8) fn main(@builtin(global_invocation_id) id:vec3u){
 let size=textureDimensions(outTex);if(any(id.xy>=size)){return;}
 let full=vec2i(textureDimensions(depth));let p=min(vec2i(id.xy)*2+vec2i(1),full-1);let material=textureLoad(mask,p,0).r;
 let z=textureLoad(depth,p,0);if(material<0.75||z>=1.0){textureStore(outTex,id.xy,vec4f(0));return;}
 let pos=world(vec2f(p)+0.5,z);let px=min(p+vec2i(1,0),full-1);let py=min(p+vec2i(0,1),full-1);
 let dx=world(vec2f(px)+0.5,textureLoad(depth,px,0))-pos;let dy=world(vec2f(py)+0.5,textureLoad(depth,py,0))-pos;
 var n=normalize(cross(dy,dx));let view=normalize(pos-_uniforms.cameraPosition.xyz);if(dot(n,view)>0.0){n=-n;}let ray=reflect(view,n);let origin=pos+n*0.08;
 var result=vec4f(0);var distance=0.25;let maxMip=i32(textureNumLevels(pyramid))-1;var mip=min(2i,maxMip);
 for(var step=0;step<40;step++){
  let point=origin+ray*distance;let clip=_uniforms.vpMatrix*vec4f(point,1);if(clip.w<=0.0){break;}
  let uv=clip.xy/clip.w*vec2f(0.5,-0.5)+0.5;if(any(uv<=vec2f(0.001))||any(uv>=vec2f(0.999))){break;}
  let dims=vec2i(textureDimensions(pyramid,mip));let scene=textureLoad(pyramid,clamp(vec2i(uv*vec2f(dims)),vec2i(0),dims-1),mip).x;
  let rz=clip.z/clip.w;
  if(rz>=scene-0.0001 && scene<1.0){if(mip>0){mip--;distance=max(0.25,distance-0.3*exp2(f32(mip)));continue;}
   let hit=world(uv*_uniforms.viewport.xy,scene);if(distance>0.3&&length(hit-point)<max(0.3,distance*0.025)){let edge=smoothstep(0.0,0.08,min(min(uv.x,uv.y),min(1.0-uv.x,1.0-uv.y)));result=vec4f(textureSampleLevel(source,linearSampler,uv,0).rgb,edge);break;}
  }
  distance+=max(0.12,distance*0.035)*exp2(f32(mip));mip=min(mip+1,maxMip);if(distance>100.0){break;}
 }
 // Only sharp glass is traced: the broad dry-asphalt lobe is not worth a march.
 if(result.a==0.0 && arrayLength(&triangles)>1u){result=trace(origin,ray);}
 let fresnel=pow(1.0-max(dot(-view,n),0.0),5.0);let strength=0.22+0.35*fresnel;
 textureStore(outTex,id.xy,vec4f(result.rgb,result.a*strength));
}`;
const compositeShader = /* wgsl */ `
${FULLSCREEN_TRIANGLE_POSITION}
@group(0) @binding(0) var source:texture_2d<f32>;
@group(0) @binding(1) var reflected:texture_2d<f32>;
@group(0) @binding(2) var mask:texture_2d<f32>;
@group(0) @binding(3) var samplerLinear:sampler;
@vertex fn vs(@builtin(vertex_index) i:u32)->@builtin(position) vec4f{return getFullscreenTrianglePosition(i);}
@fragment fn fs(@builtin(position) p:vec4f)->@location(0) vec4f {
 let pixel=vec2i(p.xy);let base=textureLoad(source,pixel,0);let m=textureLoad(mask,pixel,0).r;
 let uv=p.xy/vec2f(textureDimensions(source));let r=textureSampleLevel(reflected,samplerLinear,uv,0);
 return vec4f(mix(base.rgb,r.rgb,select(0.0,r.a,m>0.1)),base.a);
}`;

export class Reflections {
  private readonly depthPipeline: GPUComputePipeline;
  private readonly reducePipeline: GPUComputePipeline;
  private readonly tracePipeline: GPUComputePipeline;
  private readonly compositePipeline: GPURenderPipeline;
  private readonly sampler: GPUSampler;
  private nodes: GPUBuffer;
  private triangles: GPUBuffer;
  private pyramid?: GPUTexture;
  private reflection?: GPUTexture;
  private output?: GPUTexture;
  private outputView?: GPUTextureView;
  private width = 0;
  private height = 0;
  private levels = 0;
  private pyramidViews: GPUTextureView[] = [];
  private pyramidView?: GPUTextureView;
  private reflectionView?: GPUTextureView;
  private reductionGroups: GPUBindGroup[] = [];
  private depthGroup?: GPUBindGroup;
  private traceGroup?: GPUBindGroup;
  private compositeGroup?: GPUBindGroup;
  private lastDepth?: GPUTextureView;
  private lastSource?: GPUTextureView;
  private lastMask?: GPUTextureView;
  private lastAtlas?: GPUTextureView;
  constructor(private readonly device: GPUDevice) {
    const compute=(code:string)=>device.createComputePipeline({layout:'auto',compute:{module:device.createShaderModule({code}),entryPoint:'main'}});
    this.depthPipeline=compute(depthShader);this.reducePipeline=compute(reduceShader);this.tracePipeline=compute(traceShader);
    const module=device.createShaderModule({code:compositeShader});
    this.compositePipeline=device.createRenderPipeline({layout:'auto',vertex:{module,entryPoint:'vs'},fragment:{module,entryPoint:'fs',targets:[{format:'rgba16float'}]}});
    this.sampler=device.createSampler({minFilter:'linear',magFilter:'linear'});
    this.nodes=device.createBuffer({size:32,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST});
    this.triangles=device.createBuffer({size:64,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST});
    void fetch('/models/reflection-bvh.bin').then(r=>{if(!r.ok)throw new Error(`Reflection BVH: ${r.status}`);return r.arrayBuffer();}).then(data=>{
      const header=new Uint32Array(data,0,2);const nodeBytes=header[0]*32;const nodeBuffer=device.createBuffer({size:nodeBytes,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST});
      const triangleBuffer=device.createBuffer({size:header[1]*64,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST});
      device.queue.writeBuffer(nodeBuffer,0,data,16,nodeBytes);device.queue.writeBuffer(triangleBuffer,0,data,16+nodeBytes);
      this.nodes.destroy();this.triangles.destroy();this.nodes=nodeBuffer;this.triangles=triangleBuffer;this.traceGroup=undefined;
    }).catch(error=>console.error('Failed to load reflection BVH',error));
  }
  reset(){this.pyramid?.destroy();this.reflection?.destroy();this.output?.destroy();this.output=undefined;this.outputView=undefined;this.pyramid=undefined;this.reflection=undefined;this.pyramidView=undefined;this.reflectionView=undefined;this.pyramidViews=[];this.reductionGroups=[];this.depthGroup=undefined;this.traceGroup=undefined;this.compositeGroup=undefined;this.lastDepth=undefined;this.lastSource=undefined;this.lastMask=undefined;this.lastAtlas=undefined;this.width=0;this.height=0;}
  draw(ctx:PassCtx){
    if(!ctx.reflectionMask)return;
    const {device}=this;const width=ctx.viewport.width,height=ctx.viewport.height;
    if(width!==this.width||height!==this.height){
      this.reset();this.width=width;this.height=height;const halfSize:[number,number]=[Math.ceil(width/2),Math.ceil(height/2)];
      this.levels=Math.min(4,1+Math.floor(Math.log2(Math.min(...halfSize))));
      this.pyramid=device.createTexture({size:halfSize,mipLevelCount:this.levels,format:'r32float',usage:GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.STORAGE_BINDING});
      this.reflection=device.createTexture({size:[Math.ceil(width/2),Math.ceil(height/2)],format:'rgba16float',usage:GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.STORAGE_BINDING});
      this.output=device.createTexture({size:[width,height],format:'rgba16float',usage:GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.RENDER_ATTACHMENT});this.outputView=this.output.createView();
      this.pyramidView=this.pyramid.createView();this.reflectionView=this.reflection.createView();
      this.pyramidViews=Array.from({length:this.levels},(_,i)=>this.pyramid!.createView({baseMipLevel:i,mipLevelCount:1}));
      for(let i=1;i<this.levels;i++)this.reductionGroups[i]=device.createBindGroup({layout:this.reducePipeline.getBindGroupLayout(0),entries:[{binding:0,resource:this.pyramidViews[i-1]},{binding:1,resource:this.pyramidViews[i]}]});
    }
    const atlas=ctx.scene.naniteObjects[0].diffuseTextureView||ctx.scene.fallbackDiffuseTextureView;
    if(ctx.depthTexture!==this.lastDepth){this.depthGroup=undefined;this.traceGroup=undefined;this.lastDepth=ctx.depthTexture;}
    if(ctx.hdrRenderTexture!==this.lastSource||ctx.reflectionMask!==this.lastMask){this.traceGroup=undefined;this.compositeGroup=undefined;this.lastSource=ctx.hdrRenderTexture;this.lastMask=ctx.reflectionMask;}
    if(atlas!==this.lastAtlas){this.traceGroup=undefined;this.lastAtlas=atlas;}
    this.depthGroup??=device.createBindGroup({layout:this.depthPipeline.getBindGroupLayout(0),entries:[{binding:0,resource:ctx.depthTexture},{binding:1,resource:this.pyramidViews[0]}]});
    this.traceGroup??=device.createBindGroup({layout:this.tracePipeline.getBindGroupLayout(0),entries:[ctx.globalUniforms.createBindingDesc(0),{binding:1,resource:ctx.depthTexture},{binding:2,resource:this.pyramidView!},{binding:3,resource:ctx.hdrRenderTexture},{binding:4,resource:ctx.reflectionMask},{binding:5,resource:this.reflectionView!},{binding:6,resource:{buffer:this.nodes}},{binding:7,resource:{buffer:this.triangles}},{binding:8,resource:atlas},{binding:9,resource:this.sampler}]});
    for(let i=0;i<this.levels;i++){
      const pipeline=i===0?this.depthPipeline:this.reducePipeline;
      const pass=ctx.cmdBuf.beginComputePass();pass.setPipeline(pipeline);pass.setBindGroup(0,i===0?this.depthGroup:this.reductionGroups[i]);pass.dispatchWorkgroups(Math.ceil(Math.max(1,Math.ceil(width/2)>>i)/8),Math.ceil(Math.max(1,Math.ceil(height/2)>>i)/8));pass.end();
    }
    const pass=ctx.cmdBuf.beginComputePass();pass.setPipeline(this.tracePipeline);pass.setBindGroup(0,this.traceGroup);pass.dispatchWorkgroups(Math.ceil(width/16),Math.ceil(height/16));pass.end();
    this.compositeGroup??=device.createBindGroup({layout:this.compositePipeline.getBindGroupLayout(0),entries:[{binding:0,resource:ctx.hdrRenderTexture},{binding:1,resource:this.reflectionView!},{binding:2,resource:ctx.reflectionMask},{binding:3,resource:this.sampler}]});
    const render=ctx.cmdBuf.beginRenderPass({colorAttachments:[{view:this.outputView!,loadOp:'clear',storeOp:'store',clearValue:{r:0,g:0,b:0,a:0}}]});render.setPipeline(this.compositePipeline);render.setBindGroup(0,this.compositeGroup);render.draw(3);render.end();ctx.hdrRenderTexture=this.outputView!;
  }
}
