import { HDR_RENDER_TEX_FORMAT } from '../constants.ts';
import type { PassCtx } from './passCtx.ts';
import { RenderUniformsBuffer } from './renderUniformsBuffer.ts';
import { FULLSCREEN_TRIANGLE_POSITION } from './_shaderSnippets/fullscreenTriangle.wgsl.ts';

// Probe spacing and origin match the offline neighborhood geometry bake.
const GRID = 64;
const LAYERS = 4;
const PROBE_COUNT = GRID * GRID * LAYERS;
const shader = /* wgsl */ `
${RenderUniformsBuffer.SHADER_SNIPPET(0)}
${FULLSCREEN_TRIANGLE_POSITION}
struct Probe { light: vec4f, direction: vec4f };
@group(0) @binding(1) var source: texture_2d<f32>;
@group(0) @binding(2) var depthTex: texture_depth_2d;
@group(0) @binding(3) var<storage, read> oldProbes: array<Probe>;
@group(0) @binding(4) var<storage, read_write> newProbes: array<Probe>;
@group(0) @binding(5) var<storage, read> baked: array<vec4f>;

fn reconstruct(p: vec2i, z: f32) -> vec3f {
  let xy = (vec2f(p) + 0.5) / _uniforms.viewport.xy * vec2f(2,-2) + vec2f(-1,1);
  let h = _uniforms.vpMatrixInv * vec4f(xy,z,1);
  return h.xyz / h.w;
}
fn project(p: vec3f) -> vec3f {
  let h = _uniforms.vpMatrix * vec4f(p,1);
  return vec3f(h.xy / h.w * vec2f(0.5,-0.5) + 0.5, h.w);
}
fn inside(uv: vec2f) -> bool { return all(uv > vec2f(0.001)) && all(uv < vec2f(0.999)); }

// Screen-visible surfaces update the directional field. A depth test rejects light
// behind the first surface rather than treating every projected sample as visible.
@compute @workgroup_size(64)
fn update(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x;
  if (i >= 16384u) { return; }
  let layer = i / 4096u;
  let cell = vec2f(f32(i % 64u),f32((i / 64u) % 64u));
  let p = vec3f(-157.5 + cell.x * 5.0, 1.0 + f32(layer) * 5.0, -157.5 + cell.y * 5.0);
  let center = project(p);
  var sum = vec3f(0); var direction = vec3f(0); var weight = 0.0;
  if (center.z > 0.0 && inside(center.xy)) {
    for (var k = 0; k < 8; k++) {
      let a = f32(k) * 0.785398;
      let samplePoint = p + vec3f(cos(a)*5.0, select(1.0,4.0,(k & 1) == 0), sin(a)*5.0);
      let q = project(samplePoint);
      if (q.z <= 0.0 || !inside(q.xy)) { continue; }
      let px = vec2i(q.xy * _uniforms.viewport.xy);
      let z = textureLoad(depthTex,px,0);
      if (z >= 1.0) { continue; }
      let hit = reconstruct(px,z);
      let delta = hit-p; let dist = length(delta);
      if (dist < 0.3 || dist > 10.0 || distance(hit,samplePoint) > 5.5) { continue; }
      // Test the segment midpoint against the depth buffer to avoid leaking
      // irradiance through visible occluders.
      let mid = project((p+hit)*0.5);
      if (mid.z <= 0.0 || !inside(mid.xy)) { continue; }
      let mp = vec2i(mid.xy * _uniforms.viewport.xy);
      let mz = textureLoad(depthTex,mp,0);
      if (mz < 1.0 && distance(reconstruct(mp,mz),_uniforms.cameraPosition.xyz) + 0.25 < distance((p+hit)*0.5,_uniforms.cameraPosition.xyz)) { continue; }
      let radiance = min(textureLoad(source,px,0).rgb,vec3f(3));
      let w = 1.0 / (1.0 + dist*dist*0.08);
      sum += radiance*w; direction += normalize(delta)*w; weight += w;
    }
  }
  let prior = oldProbes[i];
  if (weight > 0.0) {
    let incoming = sum/weight;
    newProbes[i].light = vec4f(mix(prior.light.rgb,incoming,0.12), min(prior.light.a+0.12,1.0));
    newProbes[i].direction = vec4f(mix(prior.direction.xyz,direction/weight,0.12),0);
  } else { newProbes[i] = prior; }
}
@vertex fn vs(@builtin(vertex_index) i:u32)->@builtin(position) vec4f { return getFullscreenTrianglePosition(i); }
// Low-frequency bounce and occlusion, evaluated once per 2x2 block.
@fragment fn gather(@builtin(position) pos:vec4f)->@location(0) vec4f {
  let p=min(vec2i(pos.xy)*2,vec2i(_uniforms.viewport.xy)-1); let src=textureLoad(source,p,0); let z=textureLoad(depthTex,p,0);
  let world=reconstruct(p,z);
  let n=normalize(cross(dpdy(world),dpdx(world)));
  if (z >= 1.0 || src.a == 0.0) { return vec4f(0,0,0,1); }
  let grid=clamp((world.xz+157.5)/5.0,vec2f(0),vec2f(62.999));
  let base=vec2i(floor(grid)); let f=fract(grid);
  let height=clamp((world.y-1.0)/5.0,0.0,2.999);
  let layer=u32(floor(height)); let heightMix=fract(height);
  var indirect=vec3f(0); var staticLight=vec3f(0);
  for(var y=0;y<2;y++){ for(var x=0;x<2;x++){
    let cell=base+vec2i(x,y); let i=u32(cell.y*64+cell.x);
    let w=select(1.0-f.x,f.x,x==1)*select(1.0-f.y,f.y,y==1);
    for(var h=0u;h<2u;h++){
      let probe=oldProbes[i+(layer+h)*4096u];
      let directional=0.35+0.65*max(dot(n,normalize(probe.direction.xyz+vec3f(0,0.001,0))),0.0);
      indirect+=probe.light.rgb*probe.light.a*directional*w*select(1.0-heightMix,heightMix,h==1u);
    }
    staticLight+=baked[i].rgb*w;
  }}
  let last=vec2i(_uniforms.viewport.xy)-1;
  let radius=clamp(0.8*_uniforms.viewport.y/max(distance(world,_uniforms.cameraPosition.xyz),1.0),2.0,35.0);
  let angle=6.283185*fract(52.9829*fract(dot(pos.xy,vec2f(0.06711,0.005838))));
  var bounce=vec3f(0); var occlusion=0.0;
  for(var j=0;j<8;j++){
    let a=angle+f32(j)*2.399963; let r=radius*sqrt((f32(j)+0.5)/8.0);
    let q=clamp(p+vec2i(vec2f(cos(a),sin(a))*r),vec2i(0),last);
    let dz=textureLoad(depthTex,q,0); if(dz>=1.0){continue;}
    let delta=reconstruct(q,dz)-world; let d2=dot(delta,delta);
    if(d2<0.0001 || d2>9.0){continue;}
    let facing=max(dot(n,delta)*inverseSqrt(d2),0.0);
    let w=facing/(1.0+d2*2.0);
    bounce+=min(textureLoad(source,q,0).rgb,vec3f(2))*w;
    occlusion+=w;
  }
  // Short screen-space sun ray adds contact shadows without darkening specular peaks.
  let sun=vec3f(-0.465209,0.846116,0.260132);
  var blocked=0.0;
  for(var j=1;j<=4;j++){
    let samplePoint=world+sun*(f32(j)*0.22)+n*0.035; let q=project(samplePoint);
    if(q.z<=0.0 || !inside(q.xy)){continue;}
    let pixel=vec2i(q.xy*_uniforms.viewport.xy); let dz=textureLoad(depthTex,pixel,0);
    if(dz>=1.0){continue;}
    let hit=reconstruct(pixel,dz);
    let gap=distance(samplePoint,_uniforms.cameraPosition.xyz)-distance(hit,_uniforms.cameraPosition.xyz);
    if(gap>0.015 && gap<0.18){blocked=1.0;break;}
  }
  let shade=1.0-min(occlusion*0.035+blocked*max(dot(n,sun),0.0)*0.10,0.22);
  // Fine crevice occlusion within half a metre, gathered here at half resolution.
  let reach=clamp(0.35*_uniforms.viewport.y/max(distance(world,_uniforms.cameraPosition.xyz),0.001),3.0,48.0);
  var crevice=0.0;
  for(var i=0;i<12;i++){
    let t=(f32(i)+0.5)/12.0; let a=angle+f32(i)*2.399963;
    let q=clamp(p+vec2i(round(vec2f(cos(a),sin(a))*(1.0+t*t*reach))),vec2i(0),last);
    let v=reconstruct(q,textureLoad(depthTex,q,0))-world; let len2=dot(v,v);
    crevice+=max(dot(n,v)-0.005,0.0)*inverseSqrt(len2+0.0001)*max(0.0,1.0-len2*3.0);
  }
  return vec4f(indirect*0.055+staticLight*0.025+bounce*0.012,shade*clamp(1.0-crevice*0.14,0.48,1.0));
}
@group(0) @binding(6) var gathered: texture_2d<f32>;
// Depth-aware upsample: edges keep the light of their own surface.
@fragment fn fs(@builtin(position) pos:vec4f)->@location(0) vec4f {
  let p=vec2i(pos.xy); let src=textureLoad(source,p,0); let z=textureLoad(depthTex,p,0);
  if (z >= 1.0 || src.a == 0.0) { return src; }
  let depth=distance(reconstruct(p,z),_uniforms.cameraPosition.xyz);
  let last=vec2i(textureDimensions(gathered))-1;
  let base=p/2; let f=vec2f(p&vec2i(1))*0.5;
  var light=vec4f(0); var total=0.0;
  for(var y=0;y<2;y++){ for(var x=0;x<2;x++){
    let q=min(base+vec2i(x,y),last);
    let full=min(q*2,vec2i(_uniforms.viewport.xy)-1);
    let other=distance(reconstruct(full,textureLoad(depthTex,full,0)),_uniforms.cameraPosition.xyz);
    let w=(select(1.0-f.x,f.x,x==1)*select(1.0-f.y,f.y,y==1)+0.001)/(0.01+abs(other-depth)/depth*40.0);
    light+=textureLoad(gathered,q,0)*w; total+=w;
  }}
  light/=total;
  let diffuse=src.rgb/(vec3f(1.0)+src.rgb*0.35);
  return vec4f(src.rgb*light.a+diffuse*light.rgb,src.a);
}
`;

export class Indirect {
  private readonly compute: GPUComputePipeline;
  private readonly render: GPURenderPipeline;
  private readonly half: GPURenderPipeline;
  private gathered?: GPUTexture;
  private gatheredView?: GPUTextureView;
  private readonly probes: GPUBuffer[];
  private readonly baked: GPUBuffer;
  private texture?: GPUTexture;
  private view?: GPUTextureView;
  private groups: ({ source: GPUTextureView; depth: GPUTextureView; update: GPUBindGroup; half: GPUBindGroup; render: GPUBindGroup } | undefined)[] = [];

  constructor(device: GPUDevice) {
    const module = device.createShaderModule({ code: shader });
    this.compute = device.createComputePipeline({ layout: 'auto', compute: { module, entryPoint: 'update' } });
    this.render = device.createRenderPipeline({ layout: 'auto', vertex: { module, entryPoint: 'vs' }, fragment: { module, entryPoint: 'fs', targets: [{ format: HDR_RENDER_TEX_FORMAT }] } });
    this.half = device.createRenderPipeline({ layout: 'auto', vertex: { module, entryPoint: 'vs' }, fragment: { module, entryPoint: 'gather', targets: [{ format: HDR_RENDER_TEX_FORMAT }] } });
    this.probes = [0, 1].map(() => device.createBuffer({ size: PROBE_COUNT * 32, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST }));
    this.baked = device.createBuffer({ size: GRID * GRID * 16, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
    fetch('models/neighborhood-irradiance.bin').then(response => {
      if (!response.ok) throw new Error(`Failed to load neighborhood irradiance: ${response.status}`);
      return response.arrayBuffer();
    }).then(data => device.queue.writeBuffer(this.baked, 0, data)).catch(error => console.error(error));
  }

  reset() { this.texture?.destroy(); this.texture = undefined; this.view = undefined; this.groups = []; this.gathered?.destroy(); this.gathered = undefined; this.gatheredView = undefined; }

  draw(ctx: PassCtx) {
    const { device, viewport, frameIdx } = ctx;
    if (!this.texture) {
      this.texture = device.createTexture({ label: 'Indirect lighting', size: [viewport.width, viewport.height], format: HDR_RENDER_TEX_FORMAT, usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING });
      this.view = this.texture.createView();
      this.gathered = device.createTexture({ label: 'Half resolution indirect', size: [Math.ceil(viewport.width / 2), Math.ceil(viewport.height / 2)], format: HDR_RENDER_TEX_FORMAT, usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING });
      this.gatheredView = this.gathered.createView();
    }
    const index = frameIdx % 2;
    let groups = this.groups[index];
    if (!groups || groups.source !== ctx.hdrRenderTexture || groups.depth !== ctx.depthTexture) {
      const common = [ctx.globalUniforms.createBindingDesc(0), { binding: 1, resource: ctx.hdrRenderTexture }, { binding: 2, resource: ctx.depthTexture }];
      groups = {
        source: ctx.hdrRenderTexture,
        depth: ctx.depthTexture,
        update: device.createBindGroup({ layout: this.compute.getBindGroupLayout(0), entries: [...common, { binding: 3, resource: { buffer: this.probes[1-index] } }, { binding: 4, resource: { buffer: this.probes[index] } }] }),
        half: device.createBindGroup({ layout: this.half.getBindGroupLayout(0), entries: [...common, { binding: 3, resource: { buffer: this.probes[index] } }, { binding: 5, resource: { buffer: this.baked } }] }),
        render: device.createBindGroup({ layout: this.render.getBindGroupLayout(0), entries: [...common, { binding: 6, resource: this.gatheredView! }] }),
      };
      this.groups[index] = groups;
    }
    const compute = ctx.cmdBuf.beginComputePass();
    compute.setPipeline(this.compute); compute.setBindGroup(0, groups.update); compute.dispatchWorkgroups(PROBE_COUNT / 64); compute.end();
    const half = ctx.cmdBuf.beginRenderPass({ colorAttachments: [{ view: this.gatheredView!, loadOp: 'clear', storeOp: 'store' }] });
    half.setPipeline(this.half); half.setBindGroup(0, groups.half); half.draw(3); half.end();
    const pass = ctx.cmdBuf.beginRenderPass({ colorAttachments: [{ view: this.view!, loadOp: 'clear', storeOp: 'store' }] });
    pass.setPipeline(this.render); pass.setBindGroup(0, groups.render); pass.draw(3); pass.end();
    ctx.hdrRenderTexture = this.view!;
  }
}
