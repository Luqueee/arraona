import { CityResolve } from './city-resolve.ts';
import { loadDecor } from './decor.ts';
import { Film } from './film.ts';
import { Indirect } from './indirect.ts';
import type { PassCtx } from './passCtx.ts';
import { Reflections } from './reflections.ts';
import { loadVallesa } from './vallesa.ts';

// One full-resolution mask shared by visibility resolve, opaque detail and glass.
// A non-reflective foreground object must also overwrite the mask behind it.
export async function loadCityPipeline(device: GPUDevice): Promise<CityPipeline> {
  const detail = Promise.all([loadDecor(device), loadVallesa(device)]);
  const indirect = new Indirect(device);
  const reflections = new Reflections(device);
  const temporal = new CityResolve(device);
  const film = new Film(device);
  const [decor, car] = await detail;
  let mask: GPUTexture | undefined;
  let view: GPUTextureView | undefined;
  return {
    begin(ctx: PassCtx, clearMask: boolean) {
      if (!mask) {
        mask = device.createTexture({
          label: 'City reflection materials',
          size: [ctx.viewport.width, ctx.viewport.height],
          format: 'r8unorm',
          usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
        });
        view = mask.createView();
      }
      ctx.reflectionMask = view;
      if (clearMask) {
        // Debug and CPU paths have no deferred material output.
        ctx.cmdBuf.beginRenderPass({
          colorAttachments: [{ view: view!, loadOp: 'clear', storeOp: 'store' }],
        }).end();
      }
    },
    draw(ctx: PassCtx) {
      decor(ctx);
      car(ctx);
      indirect.draw(ctx);
      reflections.draw(ctx);
      film.atmosphere(ctx);
      temporal.draw(ctx);
      film.draw(ctx);
    },
    reset() {
      mask?.destroy();
      mask = undefined;
      view = undefined;
      indirect.reset();
      reflections.reset();
      temporal.reset();
      film.reset();
    },
  };
}

export interface CityPipeline {
  begin(ctx: PassCtx, clearMask: boolean): void;
  draw(ctx: PassCtx): void;
  reset(): void;
}
