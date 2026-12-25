import { HDR_RENDER_TEX_FORMAT } from '../constants.ts';
import type { PassCtx } from './passCtx.ts';
import { RenderUniformsBuffer } from './renderUniformsBuffer.ts';
import { FULLSCREEN_TRIANGLE_POSITION } from './_shaderSnippets/fullscreenTriangle.wgsl.ts';

const shader=/* wgsl */ `
${FULLSCREEN_TRIANGLE_POSITION}
${RenderUniformsBuffer.SHADER_SNIPPET(0)}
struct History { vp:mat4x4f, phase:vec4f }
@group(0) @binding(1) var source: texture_2d<f32>;
@group(0) @binding(2) var depthTex: texture_depth_2d;
@group(0) @binding(3) var history: texture_2d<f32>;
@group(0) @binding(4) var filtered: sampler;
@group(0) @binding(5) var<uniform> prev: History;
@vertex fn vs(@builtin(vertex_index) i:u32)->@builtin(position) vec4f {return getFullscreenTrianglePosition(i);}
fn reconstruct(p:vec2i,z:f32)->vec3f {
  let xy=(vec2f(p)+0.5)/_uniforms.viewport.xy*vec2f(2,-2)+vec2f(-1,1);
  let h=_uniforms.vpMatrixInv*vec4f(xy,z,1);
  return h.xyz/h.w;
}
@fragment fn fs(@builtin(position) pos:vec4f)->@location(0) vec4f {
  let p=vec2i(pos.xy);
  let last=vec2i(_uniforms.viewport.xy)-1;
  let z=textureLoad(depthTex,p,0);
  let world=reconstruct(p,z);
  var color=textureLoad(source,p,0).rgb;
  var lo=color;var hi=color;
  for(var j=0;j<4;j++){
    let offsets=array<vec2i,4>(vec2i(1,0),vec2i(-1,0),vec2i(0,1),vec2i(0,-1));
    let c=textureLoad(source,clamp(p+offsets[j],vec2i(0),last),0).rgb;
    lo=min(lo,c);hi=max(hi,c);
  }
  // All geometry in this capture is rigid and stationary. Derive camera motion
  // per pixel in registers, without a second full-resolution velocity target.
  let old=prev.vp*vec4f(world,1);
  if(prev.phase.y>0.0 && old.w>0.0){
    let currentUV=pos.xy/_uniforms.viewport.xy;
    let jitteredUV=old.xy/old.w*vec2f(0.5,-0.5)+0.5;
    let velocity=(jitteredUV-currentUV)*_uniforms.viewport.xy-prev.phase.zw;
    // History is stored unjittered: follow camera motion only.
    let previousUV=currentUV+velocity/_uniforms.viewport.xy;
    if(length(velocity)<0.05){
      // Nothing moved: keep accumulating jittered samples, including sub-pixel
      // rails and sky edges that any depth or colour rejection would flicker.
      color=mix(color,textureLoad(history,p,0).rgb,0.9);
    } else if(all(previousUV>vec2f(0)) && all(previousUV<vec2f(1))){
      let prior=textureSampleLevel(history,filtered,previousUV,0);
      let depthMismatch=abs(prior.a-old.w)/max(0.06,old.w*0.015);
      let mismatch=select(depthMismatch,select(0.0,1.0,prior.a>0.0),z>=1.0);
      if(mismatch<1.0){
        let clipped=clamp(prior.rgb,lo*0.65-0.01,hi+0.025);
        let luma=vec3f(0.2126,0.7152,0.0722);
        let change=abs(dot(clipped-color,luma))/(0.2+dot(clipped+color,luma));
        let trust=(1.0-smoothstep(0.35,1.0,mismatch))*(1.0-0.7*change);
        let weight=mix(0.86,0.48,smoothstep(0.0,12.0,length(velocity)));
        color=mix(color,clipped,weight*trust);
      }
    }
  }
  return vec4f(color,select((_uniforms.vpMatrix*vec4f(world,1)).w,0.0,z>=1.0));
}
`;

export class CityResolve {
  private pipeline:GPURenderPipeline;
  private history:GPUTexture[]=[];
  private groups:GPUBindGroup[]=[];
  private views:GPUTextureView[]=[];
  private previous=new Float32Array(20);
  private matrix:GPUBuffer;
  private jitterX = 0;
  private jitterY = 0;
  constructor(device:GPUDevice){
    const module=device.createShaderModule({code:shader});
    this.pipeline=device.createRenderPipeline({layout:'auto',vertex:{module,entryPoint:'vs'},fragment:{module,entryPoint:'fs',targets:[{format:HDR_RENDER_TEX_FORMAT}]}});
    this.matrix=device.createBuffer({size:80,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST});
  }
  reset(){
    this.history.forEach(t=>t.destroy());this.history=[];this.previous.fill(0);
  }
  draw(ctx:PassCtx){
    const {device,viewport,frameIdx}=ctx;
    if(!this.history.length){
      const sampler=device.createSampler({minFilter:'linear',magFilter:'linear'});
      this.history=[0,1].map(i=>device.createTexture({label:'Temporal '+i,size:[viewport.width,viewport.height],format:HDR_RENDER_TEX_FORMAT,usage:GPUTextureUsage.RENDER_ATTACHMENT|GPUTextureUsage.TEXTURE_BINDING}));
      this.views=this.history.map(t=>t.createView());
      this.groups=this.views.map((_,i)=>device.createBindGroup({layout:this.pipeline.getBindGroupLayout(0),entries:[ctx.globalUniforms.createBindingDesc(0),
        {binding:1,resource:ctx.hdrRenderTexture},{binding:2,resource:ctx.depthTexture},{binding:3,resource:this.views[1-i]},
        {binding:4,resource:sampler},{binding:5,resource:{buffer:this.matrix}}]}));
    }
    const x = -ctx.projMatrix[8] * 0.5 * viewport.width;
    const y = ctx.projMatrix[9] * 0.5 * viewport.height;
    this.previous[18] = this.jitterX - x;
    this.previous[19] = this.jitterY - y;
    this.jitterX = x;
    this.jitterY = y;
    device.queue.writeBuffer(this.matrix,0,this.previous);
    this.previous.set(ctx.vpMatrix);this.previous[17]=1;
    const i=frameIdx%2;
    const pass=ctx.cmdBuf.beginRenderPass({colorAttachments:[{view:this.views[i],loadOp:'clear',storeOp:'store'}]});
    pass.setPipeline(this.pipeline);pass.setBindGroup(0,this.groups[i]);pass.draw(3);pass.end();
    ctx.hdrRenderTexture=this.views[i];
  }
}
