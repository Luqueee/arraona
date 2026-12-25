import { getDiffuseTexture } from '../../scene/scene.ts';
import type { NaniteObject } from '../../scene/naniteObject.ts';
import { PIPELINE_DEPTH_STENCIL_ON, PIPELINE_PRIMITIVE_TRIANGLE_LIST, getClearColorVec3, useColorAttachment, useDepthStencilAttachment } from '../_shared.ts';
import { roadPbrView, sunBindings } from '../city-sun.ts';
import type { PassCtx } from '../passCtx.ts';
import { VISIBILITY_RESOLVE_SHADER, VISIBILITY_SHADER } from './visibility.wgsl.ts';

export class NaniteVisibility {
  private readonly raster: GPURenderPipeline;
  private readonly resolve: GPURenderPipeline;
  private texture?: GPUTexture;
  private view?: GPUTextureView;
  private width = 0;
  private height = 0;
  private rasterBindings = new WeakMap<NaniteObject, GPUBindGroup>();
  private resolveBindings = new WeakMap<NaniteObject, GPUBindGroup>();

  constructor(private readonly device: GPUDevice, format: GPUTextureFormat) {
    const raster = device.createShaderModule({ label: 'nanite-visibility', code: VISIBILITY_SHADER() });
    const resolve = device.createShaderModule({ label: 'nanite-visibility-resolve', code: 'diagnostic(off, derivative_uniformity);\n' + VISIBILITY_RESOLVE_SHADER() });
    this.raster = device.createRenderPipeline({
      layout: 'auto', vertex: { module: raster, entryPoint: 'vs' },
      fragment: { module: raster, entryPoint: 'fs', targets: [{ format: 'rgba32uint' }] },
      primitive: PIPELINE_PRIMITIVE_TRIANGLE_LIST, depthStencil: PIPELINE_DEPTH_STENCIL_ON,
    });
    this.resolve = device.createRenderPipeline({
      layout: 'auto', vertex: { module: resolve, entryPoint: 'resolve_vs' },
      fragment: { module: resolve, entryPoint: 'resolve_fs', targets: [{ format }, { format: 'r8unorm' }] },
      primitive: PIPELINE_PRIMITIVE_TRIANGLE_LIST,
    });
  }

  reset() {
    this.texture?.destroy();
    this.texture = undefined;
    this.view = undefined;
    this.width = this.height = 0;
    this.resolveBindings = new WeakMap();
  }

  draw(ctx: PassCtx, object: NaniteObject, loadOp: GPULoadOp) {
    const { width, height } = ctx.viewport;
    if (!this.texture || this.width !== width || this.height !== height) {
      this.reset();
      this.width = width;
      this.height = height;
      this.texture = this.device.createTexture({
        label: 'nanite-visibility', size: [width, height], format: 'rgba32uint',
        usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
      });
      this.view = this.texture.createView();
    }
    const buffers = object.buffers;
    let rasterBindings = this.rasterBindings.get(object);
    if (!rasterBindings) {
      rasterBindings = this.device.createBindGroup({ layout: this.raster.getBindGroupLayout(0), entries: [
        ctx.globalUniforms.createBindingDesc(0), buffers.bindMeshletData(1),
        buffers.bindDrawnMeshletsList(2), object.bindInstanceTransforms(3),
        buffers.bindVertexPositions(4), buffers.bindIndexBuffer(7),
      ] });
      this.rasterBindings.set(object, rasterBindings);
    }
    let resolveBindings = this.resolveBindings.get(object);
    if (!resolveBindings) {
      resolveBindings = this.device.createBindGroup({ layout: this.resolve.getBindGroupLayout(0), entries: [
        ctx.globalUniforms.createBindingDesc(0), buffers.bindMeshletData(1),
        object.bindInstanceTransforms(3), buffers.bindVertexPositions(4),
        buffers.bindVertexNormals(5), buffers.bindVertexUVs(6), buffers.bindIndexBuffer(7),
        { binding: 8, resource: getDiffuseTexture(ctx.scene, object) },
        { binding: 9, resource: ctx.scene.samplerLinear },
        ...sunBindings(this.device, object.originalMesh),
        { binding: 12, resource: roadPbrView(this.device) },
        { binding: 13, resource: this.view! },
      ] });
      this.resolveBindings.set(object, resolveBindings);
    }
    const visibility = ctx.cmdBuf.beginRenderPass({
      label: 'Nanite visibility',
      colorAttachments: [{ view: this.view!, loadOp: 'clear', storeOp: 'store', clearValue: { r: 0, g: 0, b: 0, a: 0 } }],
      depthStencilAttachment: useDepthStencilAttachment(ctx.depthTexture, loadOp),
    });
    visibility.setPipeline(this.raster);
    visibility.setBindGroup(0, rasterBindings);
    object.buffers.cmdDrawMeshletsHardwareIndirect(visibility);
    visibility.end();
    const clear = getClearColorVec3();
    const shading = ctx.cmdBuf.beginRenderPass({
      label: 'Nanite visibility resolve',
      colorAttachments: [
        useColorAttachment(ctx.hdrRenderTexture, [clear[0], clear[1], clear[2], 0], loadOp),
        useColorAttachment(ctx.reflectionMask!, [0, 0, 0], loadOp),
      ],
    });
    shading.setPipeline(this.resolve);
    shading.setBindGroup(0, resolveBindings);
    shading.draw(3);
    shading.end();
  }
}
