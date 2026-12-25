import { DEPTH_FORMAT, HDR_RENDER_TEX_FORMAT } from '../constants.ts';
import type { PassCtx } from './passCtx.ts';
import { RenderUniformsBuffer } from './renderUniformsBuffer.ts';
import { CITY_LIGHT, SUN, sunBindings, detailShadow } from './city-sun.ts';

const common = /* wgsl */ `
@group(0) @binding(1) var atlas: texture_2d<f32>;
@group(0) @binding(2) var signs: texture_2d<f32>;
@group(0) @binding(3) var tap: sampler;
struct Input {
  @location(0) pos: vec3f, @location(1) normal: vec3f,
  @location(2) uv: vec2f, @location(3) tint: vec4f,
}
struct Pixel {
  @invariant @builtin(position) clip: vec4f, @location(0) pos: vec3f, @location(1) normal: vec3f,
  @location(2) uv: vec2f, @location(3) tint: vec4f,
}
// rgb is the albedo, a is the cut-out coverage. It never discards, so the lit
// pass keeps early depth rejection.
fn surface(s:Pixel)->vec4f {
  let layer = i32(round(s.tint.w));
  if(layer <= -2){
    let h = fract(s.tint.w)*100.0;
    let y = s.uv.y;
    let x = s.uv.x;
    var bars = abs(fract(x/0.115)-0.5)<0.066 || abs(y-0.07)<0.01;
    if(layer == -4){bars = abs(fract(y*6.0/(h-0.1))-0.5)*(h-0.1)<0.054 || abs(fract(x/1.1)-0.5)<0.017;}
    if(layer == -5){bars = fract(x/1.2)<0.017;}
    return vec4f(s.tint.rgb,select(1.0,0.0,y>h || (y<h-0.044 && !bars)));
  }
  if(layer == -1){return vec4f(s.tint.rgb,1);}
  if(layer == 22){return vec4f(textureSampleLevel(signs,tap,s.uv,0).rgb*0.9,1);}
  let cell = vec2f(f32(layer%8),f32(layer/8));
  let texel = textureSampleLevel(atlas,tap,(cell*512.0+0.5+fract(s.uv)*511.0)/4096.0,0);
  return vec4f(texel.rgb*s.tint.rgb,select(1.0,0.0,texel.a < select(0.42,0.15,layer<11)));
}
`;

async function texture(device:GPUDevice,path:string) {
  const bitmap=await createImageBitmap(await (await fetch('/models/'+path)).blob(),{colorSpaceConversion:'none',premultiplyAlpha:'none'});
  const size=[bitmap.width,bitmap.height];
  const tex=device.createTexture({size,format:'rgba8unorm-srgb',usage:GPUTextureUsage.COPY_DST|GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.RENDER_ATTACHMENT});
  device.queue.copyExternalImageToTexture({source:bitmap},{texture:tex},size);
  bitmap.close();
  return tex.createView();
}

export async function loadDecor(device:GPUDevice){
  const [data,atlas,signs]=await Promise.all([fetch('/models/decor.bin').then(r=>r.arrayBuffer()),texture(device,'decor.webp'),texture(device,'signs.png')]);
  const offset=8+new Uint32Array(data,0,1)[0]*4;
  const count=(data.byteLength-offset)/4;
  const buffer=device.createBuffer({size:data.byteLength,usage:GPUBufferUsage.VERTEX|GPUBufferUsage.INDEX|GPUBufferUsage.COPY_DST});
  device.queue.writeBuffer(buffer,0,data);
  const resources=[{binding:1,resource:atlas},{binding:2,resource:signs},{binding:3,resource:device.createSampler({minFilter:'linear',magFilter:'linear'})}];
  // Cut-out depth is laid down first so hidden leaves are never lit.
  function pipeline(kind:'shadow'|'depth'|'lit'){
    const shadow=kind==='shadow';
    const module=device.createShaderModule({code:common+(shadow?SUN:RenderUniformsBuffer.SHADER_SNIPPET(0)+(kind==='lit'?CITY_LIGHT:''))+`
      @vertex fn vs(v:Input)->Pixel {
        return Pixel(${shadow?'sunClip(v.pos)':'_uniforms.vpMatrix*vec4f(v.pos,1)'},v.pos,v.normal,v.uv,v.tint);
      }
    `+(kind!=='lit'?`@fragment fn fs(s:Pixel){ if(surface(s).a<0.5){discard;} }`:`
      struct Outputs { @location(0) color: vec4f, @location(1) reflection: f32 }
      @fragment fn fs(s:Pixel,@builtin(front_facing) front:bool)->Outputs {
        let albedo=surface(s).rgb;
        // Leaf cards carry a rounded crown normal that must not flip with the card.
        let leaf=s.tint.w>=6.0 && s.tint.w<8.0;
        let n=normalize(select(-s.normal,s.normal,front||leaf));
        var color=cityLighting(albedo,s.pos,n,_uniforms.cameraPosition.xyz);
        if(s.tint.w>=3.0 && s.tint.w<11.0){
          let view=normalize(_uniforms.cameraPosition.xyz-s.pos);
          let transmission=pow(max(dot(view,-sunDir),0.0),2.0)*max(dot(-n,sunDir),0.0);
          color+=albedo*sunEnergy*transmission*0.12*visibility(s.pos,-n);
        }
        return Outputs(vec4f(color,1),0.0);
      }`)});
    return device.createRenderPipeline({layout:'auto',vertex:{module,entryPoint:'vs',buffers:[{arrayStride:48,attributes:[
      {shaderLocation:0,offset:0,format:'float32x3'},{shaderLocation:1,offset:12,format:'float32x3'},
      {shaderLocation:2,offset:24,format:'float32x2'},{shaderLocation:3,offset:32,format:'float32x4'}]}]},
      fragment:{module,entryPoint:'fs',targets:kind==='lit'?[{format:HDR_RENDER_TEX_FORMAT},{format:'r8unorm'}]:[]},
      depthStencil:{format:shadow?'depth32float':DEPTH_FORMAT,depthCompare:kind==='lit'?'equal':'less-equal',depthWriteEnabled:kind!=='lit',depthBiasSlopeScale:shadow?1.8:0}});
  }
  function draw(pass:GPURenderPassEncoder,p:GPURenderPipeline,g:GPUBindGroup){
    pass.setPipeline(p);pass.setBindGroup(0,g);pass.setVertexBuffer(0,buffer,8,offset-8);
    pass.setIndexBuffer(buffer,'uint32',offset);pass.drawIndexed(count);
  }
  const caster=pipeline('shadow'),prepass=pipeline('depth'),lit=pipeline('lit');
  const shadowGroup=device.createBindGroup({layout:caster.getBindGroupLayout(0),entries:resources});
  detailShadow.set(device,pass=>draw(pass,caster,shadowGroup));
  let group:GPUBindGroup, depthGroup:GPUBindGroup;
  return (ctx:PassCtx)=>{
    group??=device.createBindGroup({layout:lit.getBindGroupLayout(0),entries:[ctx.globalUniforms.createBindingDesc(0),...resources,...sunBindings(device,ctx.scene.naniteObjects[0].originalMesh)]});
    depthGroup??=device.createBindGroup({layout:prepass.getBindGroupLayout(0),entries:[ctx.globalUniforms.createBindingDesc(0),...resources]});
    const depth=ctx.cmdBuf.beginRenderPass({colorAttachments:[],depthStencilAttachment:{view:ctx.depthTexture,depthLoadOp:'load',depthStoreOp:'store'}});
    draw(depth,prepass,depthGroup);depth.end();
    const pass=ctx.cmdBuf.beginRenderPass({colorAttachments:[{view:ctx.hdrRenderTexture,loadOp:'load',storeOp:'store'},{view:ctx.reflectionMask,loadOp:'load',storeOp:'store'}],depthStencilAttachment:{view:ctx.depthTexture,depthLoadOp:'load',depthStoreOp:'store'}});
    draw(pass,lit,group);pass.end();
  };
}
