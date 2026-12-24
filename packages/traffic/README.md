# @arraona/traffic

Builds the road network and visibility data used by simulated traffic.

`traffic-source` prepares road data for `NetworkBuilder`. `RoadMask` and `SightMask` represent drivable space and visibility.

Keep worker scheduling and rendering in the [web client](../../apps/web/src/app/engine/traffic/). Player GPS routes belong in [navigation](../navigation/README.md).

[Public API](./src/index.ts) · Import from `@arraona/traffic`, not from internal files.

## Source layout

- [network](./src/network/): `network-builder`, `streets`, `traffic-source`.
- [roads](./src/roads/): `raster`, `signals`.

## Tests

Run `bun run test` inside `packages/traffic`, or use these commands from the repository root:

- `bunx turbo run test --filter=@arraona/traffic` — this package only.
- `bun run test:integration` — application and cross-domain tests.
- `bun run test` — all packages and integration tests.
