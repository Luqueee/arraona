# Native geometry and desktop viewer

`geometry/` groups triangles in Rust. The browser can run this kernel in a world worker via WebAssembly. `desktop/` uses the same crate directly to inspect one cell with wgpu. It is a ground viewer, not a desktop build of the driving game.

Run the commands below from the repository root. Install [Bun](https://bun.sh/) and [Rust via rustup](https://rustup.rs/), then run `bun install --frozen-lockfile`. On macOS, install the Xcode Command Line Tools for the linker. The geometry crate pins Rust 1.96.1 and the `wasm32-unknown-unknown` target in [rust-toolchain.toml](geometry/rust-toolchain.toml).

## Try the web kernel

```sh
bun run geometry:build
bun test native/geometry/geometry.test.ts
bun run dev
```

The build writes `public/geometry/scalar.wasm` and `public/geometry/simd.wasm`. Rebuild after changing Rust. Open the **city** on the URL printed by Vite; the test track does not stream city geometry. See the [project README](../README.md) for map setup.

| Query | Geometry path |
| --- | --- |
| `?geometry=ts` | TypeScript reference |
| `?geometry=scalar` | WebAssembly without SIMD |
| `?geometry=simd` | WebAssembly with SIMD128 |

Renderer selection is independent. For example, `?renderer=webgpu&geometry=simd&ao=spiral&aa=taa` also selects the experimental WebGPU renderer, spiral ambient occlusion and temporal anti-aliasing. A requested WASM variant can fall back to TypeScript. Check `geometryEffective` in benchmark results before comparing runs.

## Inspect a cell on desktop

Choose an existing `x_z` directory containing `terrain.bin`, `streets.json` and `props.json`. Exporting reads the map without publishing or modifying it.

```sh
out=$(mktemp -d)
bun native/desktop/export-cell.ts public/world/cells/0_0 "$out/ground.json"
cargo run --locked --manifest-path native/desktop/Cargo.toml -- "$out/ground.json" --offscreen "$out/ground.png"
```

The command writes a 1280 × 720 PNG and prints the GPU adapter, bounds and triangle counts by surface. Offscreen rendering still needs a compatible GPU. On macOS check that the adapter reports Metal. To explore the same export in a window, omit `--offscreen`:

```sh
cargo run --locked --manifest-path native/desktop/Cargo.toml -- "$out/ground.json"
```

Use **WASD** to move, **arrow keys** to look around, **E** to rise and **Q** to descend. Close the window to exit. The viewer uses approximate flat colors, not the web materials, lighting or post-processing. Compare geometry and bounds, not FPS or visual quality, with the full city.

## Rust checks

```sh
(cd native/geometry && cargo test --locked)
(cd native/desktop && cargo test --locked)
```

Keep `Cargo.lock` files under version control. Do not commit `target/`, generated WASM, cell exports or screenshots.
