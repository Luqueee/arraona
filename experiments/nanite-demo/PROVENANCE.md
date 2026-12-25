# Nanite WebGPU demo of Calle Calderon

An isolated proof of concept. It is not part of the game, its workspaces or its
quality checks.

```sh
cd experiments/nanite-demo
bun install --frozen-lockfile
node esbuild-script.js      # writes build/
npx http-server build -p 5194
```

## Sources

- Renderer: fork of [Scthe/nanite-webgpu](https://github.com/Scthe/nanite-webgpu)
  at `b9cd33f`, MIT (see `LICENSE`). Its sample models are not included.
- Street geometry, signs and the car (`neighborhood*`, `decor*`, `vallesa.bin`,
  `signs.png`): snapshots exported from the Arraona game. Their data sources and
  licences are the ones listed in the game credits
  (`apps/web/src/features/game-controls/credits/`).
- Tree species and positions (`tools/tree-inventory.json`): Ajuntament de
  Sabadell, street tree inventory.
- Photographic textures: ambientCG, CC0 1.0 (`static/models/TEXTURES.md`).

## Regenerating assets

`tools/build-facades.mjs` and `tools/build-trees.mjs` read the `*.orig.*`
snapshots. The facade script also needs the ambientCG archives listed in its
header. The game export and the irradiance, reflection BVH and HDR probe bakes
were one-off steps and have no script here.
