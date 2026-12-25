import { copyFile, mkdir } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const crate = dirname(fileURLToPath(import.meta.url));
const output = resolve(crate, "../../public/geometry");
await mkdir(output, { recursive: true });
for (const variant of ["scalar", "simd"] as const) {
  const build = Bun.spawn(["cargo", "build", "--locked", "--release", "--target", "wasm32-unknown-unknown"], {
    cwd: crate,
    env: {
      ...process.env,
      RUSTFLAGS: variant === "simd" ? "-C target-feature=+simd128" : "-C target-feature=-simd128",
    },
    stdout: "inherit",
    stderr: "inherit",
  });
  if ((await build.exited) !== 0) throw new Error(`Failed to build ${variant} geometry`);
  await copyFile(
    resolve(crate, "target/wasm32-unknown-unknown/release/arraona_geometry.wasm"),
    resolve(output, `${variant}.wasm`),
  );
}
