import { assertIsGPUTextureView } from '../../utils/webgpu.ts';
import {
  labelShader,
  labelPipeline,
  assignResourcesToBindings2,
  BindingsCache,
  getClearColorVec3,
  useColorAttachment,
} from '../_shared.ts';
import { SHADER_PARAMS, SHADER_CODE } from './presentPass.wgsl.ts';
import { PassCtx } from '../passCtx.ts';
import { cmdDrawFullscreenTriangle } from '../_shaderSnippets/fullscreenTriangle.wgsl.ts';
import { filmOutputs } from '../film.ts';

export class PresentPass {
  public static NAME: string = 'PresentPass';

  private readonly renderPipeline: GPURenderPipeline;
  private readonly filmPipeline: GPURenderPipeline;
  private readonly bindingsCache = new BindingsCache();
  private filmBindings = new WeakMap<GPUTextureView, GPUBindGroup>();

  constructor(device: GPUDevice, outTextureFormat: GPUTextureFormat) {
    const shaderModule = device.createShaderModule({
      label: labelShader(PresentPass),
      code: SHADER_CODE(),
    });

    this.filmPipeline = device.createRenderPipeline({
      label: 'Present film',
      layout: 'auto',
      vertex: { module: shaderModule, entryPoint: 'main_vs' },
      fragment: { module: shaderModule, entryPoint: 'film_fs', targets: [{ format: outTextureFormat }] },
      primitive: { topology: 'triangle-list' },
    });

    this.renderPipeline = device.createRenderPipeline({
      label: labelPipeline(PresentPass),
      layout: 'auto',
      vertex: {
        module: shaderModule,
        entryPoint: 'main_vs',
        buffers: [],
      },
      fragment: {
        module: shaderModule,
        entryPoint: 'main_fs',
        targets: [{ format: outTextureFormat }],
      },
      primitive: { topology: 'triangle-list' },
    });
  }

  onViewportResize = () => {
    this.bindingsCache.clear();
    this.filmBindings = new WeakMap();
  };

  cmdDraw(ctx: PassCtx, screenTexture: GPUTextureView) {
    const { cmdBuf, profiler } = ctx;
    assertIsGPUTextureView(screenTexture);

    const renderPass = cmdBuf.beginRenderPass({
      label: PresentPass.NAME,
      colorAttachments: [
        // TBH no need for clear as we override every pixel
        useColorAttachment(screenTexture, getClearColorVec3()),
      ],
      timestampWrites: profiler?.createScopeGpu(PresentPass.NAME),
    });

    const isFilm = filmOutputs.has(ctx.hdrRenderTexture);
    let bindings: GPUBindGroup;
    if (isFilm) {
      let cached = this.filmBindings.get(ctx.hdrRenderTexture);
      if (!cached) {
        cached = ctx.device.createBindGroup({
          layout: this.filmPipeline.getBindGroupLayout(0),
          entries: [{ binding: SHADER_PARAMS.bindings.textureSrc, resource: ctx.hdrRenderTexture }],
        });
        this.filmBindings.set(ctx.hdrRenderTexture, cached);
      }
      bindings = cached;
    } else {
      bindings = this.bindingsCache.getBindings(String(ctx.frameIdx % 2), () => this.createBindings(ctx));
    }
    renderPass.setBindGroup(0, bindings);
    renderPass.setPipeline(isFilm ? this.filmPipeline : this.renderPipeline);
    cmdDrawFullscreenTriangle(renderPass);
    renderPass.end();
  }

  private createBindings = ({
    device,
    globalUniforms,
    hdrRenderTexture,
  }: PassCtx): GPUBindGroup => {
    const b = SHADER_PARAMS.bindings;

    return assignResourcesToBindings2(
      PresentPass,
      '000',
      device,
      this.renderPipeline,
      [
        globalUniforms.createBindingDesc(b.renderUniforms),
        { binding: b.textureSrc, resource: hdrRenderTexture },
      ]
    );
  };
}
