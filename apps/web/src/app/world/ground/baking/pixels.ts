export type Field = Float32Array;
export const toLinear = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
export const toSrgb = (v: number) => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);
export const clamp = (v: number, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, v));
export const step = (a: number, b: number, v: number) => {
  const t = clamp((v - a) / (b - a));
  return t * t * (3 - 2 * t);
};
/** Convert height and metres per pixel to a normal map with roughness in blue. */
export function normals(height: Field, size: number, pixel: number, roughness: (i: number) => number): Uint8Array {
  const out = new Uint8Array(size * size * 3);
  for (let y = 0; y < size; y++) {
    const up = ((y + size - 1) % size) * size;
    const down = ((y + 1) % size) * size;
    for (let x = 0; x < size; x++) {
      const i = y * size + x;
      const gx = (height[y * size + ((x + 1) % size)]! - height[y * size + ((x + size - 1) % size)]!) / (2 * pixel);
      const gy = (height[up + x]! - height[down + x]!) / (2 * pixel);
      const scale = 1 / Math.hypot(gx, gy, 1);
      out[i * 3] = Math.round((-gx * scale * 0.5 + 0.5) * 255);
      out[i * 3 + 1] = Math.round((-gy * scale * 0.5 + 0.5) * 255);
      out[i * 3 + 2] = Math.round(clamp(roughness(i)) * 255);
    }
  }
  return out;
}

/** Write linear RGB in sRGB byte order, leaving alpha untouched. */
export const paint = (out: Uint8Array, at: number, r: number, g: number, b: number) => {
  out[at] = Math.round(255 * toSrgb(clamp(r)));
  out[at + 1] = Math.round(255 * toSrgb(clamp(g)));
  out[at + 2] = Math.round(255 * toSrgb(clamp(b)));
};
