import sharp from "sharp";
export const OUT = "public/textures/ground";
/** Encode colour and optional coverage without changing the source buffer. */
export async function saveColor(name: string, size: number, rgb: Uint8Array, quality: number, channels: 3 | 4 = 3) {
  await sharp(rgb, { raw: { width: size, height: size, channels } })
    .webp({ quality, effort: 6, smartSubsample: true })
    .toFile(`${OUT}/${name}_c.webp`);
}
/** Keep full chroma resolution for packed normal and roughness channels. */
export async function saveNormal(name: string, size: number, rgb: Uint8Array, quality = 88) {
  await sharp(rgb, { raw: { width: size, height: size, channels: 3 } })
    .jpeg({ quality, chromaSubsampling: "4:4:4", mozjpeg: true })
    .toFile(`${OUT}/${name}_n.jpg`);
}
