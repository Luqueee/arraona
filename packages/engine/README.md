# @arraona/engine

Three.js rendering primitives for Arraona. Import named exports from [the public API](./src/index.ts). The web adapter owns the render loop, scene lifetime, workers and user input. Simulation supplies poses and terrain queries; the engine does not schedule physics steps.

- [rendering](./src/rendering/): camera, atmosphere and event markers.
- [actors](./src/actors/): character poses, vehicle meshes and damage.
- [effects](./src/effects/): particles, tyre marks and exhaust.
- [world](./src/world/): cell geometry, buildings, surfaces and water.
- [signs](./src/signs/): lettering, symbols and panels.
- [core](./src/core/): audio helpers and CPU/GPU frame measurements.

Run `bun run test` and `bun run typecheck` in this directory, or `bun run test` and `bun run check` from the repository root.
