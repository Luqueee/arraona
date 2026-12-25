import { cp, mkdir, rm } from "node:fs/promises";
import sharp from "sharp";
import { graphicsFingerprint } from "@arraona/shared";
import { TEXTURES } from "../../../apps/web/src/app/world/ground/materials/textures";

const output = `${process.env.WORLD_FOLDER ?? "public/world"}/ground-ktx2`;
const encoder = process.env.BASISU ?? "basisu";
if (!Bun.which(encoder))
  throw new Error(`Basis Universal encoder not found: ${encoder}. Set BASISU to its executable.`);
const versionProcess = Bun.spawn([encoder, "-version"], { stdout: "pipe", stderr: "pipe" });
const [encoderVersion, versionError, versionExit] = await Promise.all([
  new Response(versionProcess.stdout).text(),
  new Response(versionProcess.stderr).text(),
  versionProcess.exited,
]);
if (versionExit !== 0) throw new Error(`Cannot identify Basis Universal encoder: ${versionError}`);
await mkdir(output, { recursive: true });
const entries: Record<string, { source: string; hash: string; colorSpace: "srgb" | "linear" }> = {};
const png = `${output}/input.png`;
try {
  for (const [name, url] of Object.entries(TEXTURES)) {
    const source = Bun.file(`public${url}`);
    const bytes = new Uint8Array(await source.arrayBuffer());
    const colorSpace = name.endsWith("_c") ? "srgb" : "linear";
    await sharp(bytes).png().toFile(png);
    const result = Bun.spawn(
      [
        encoder,
        "-file",
        png,
        "-output_file",
        `${output}/${name}.ktx2`,
        "-ktx2",
        "-uastc",
        "-mipmap",
        "-y_flip",
        ...(colorSpace === "linear" ? ["-linear"] : []),
      ],
      { stdout: "ignore", stderr: "inherit" },
    );
    if ((await result.exited) !== 0) throw new Error(`Basis encoder failed for ${name}`);
    entries[name] = {
      source: await graphicsFingerprint(bytes),
      hash: await graphicsFingerprint(new Uint8Array(await Bun.file(`${output}/${name}.ktx2`).arrayBuffer())),
      colorSpace,
    };
  }
  const basis = `${import.meta.dir}/../../../node_modules/three/examples/jsm/libs/basis`;
  await cp(`${basis}/basis_transcoder.js`, `${output}/basis_transcoder.js`);
  await cp(`${basis}/basis_transcoder.wasm`, `${output}/basis_transcoder.wasm`);
  await Bun.write(
    `${output}/manifest.json`,
    JSON.stringify({ version: 1, encoder: "basisu-uastc", encoderVersion: encoderVersion.trim(), entries }),
  );
} finally {
  await rm(png, { force: true });
}
