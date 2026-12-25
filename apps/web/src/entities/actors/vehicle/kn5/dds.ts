export interface DecodedDds {
  width: number;
  height: number;
  rgba: Uint8ClampedArray<ArrayBuffer>;
}

type DdsReader = { bytes: Uint8Array; view: DataView; output: DecodedDds };

function writePixel(output: DecodedDds, x: number, y: number, colors: readonly number[]) {
  if (x >= output.width || y >= output.height) return;
  const p = (y * output.width + x) * 4;
  output.rgba[p] = colors[0]!;
  output.rgba[p + 1] = colors[1]!;
  output.rgba[p + 2] = colors[2]!;
  output.rgba[p + 3] = 255;
}

function setColor(colors: Uint8Array, offset: number, value: number) {
  colors[offset] = Math.round(((value >>> 11) * 255) / 31);
  colors[offset + 1] = Math.round((((value >>> 5) & 63) * 255) / 63);
  colors[offset + 2] = Math.round(((value & 31) * 255) / 31);
}

function decodeBlock(
  reader: DdsReader,
  bx: number,
  by: number,
  settings: { pos: number; dxt5: boolean; colors: Uint8Array },
) {
  const { pos, dxt5, colors } = settings;
  const c0 = reader.view.getUint16(pos, true);
  const c1 = reader.view.getUint16(pos + 2, true);
  setColor(colors, 0, c0);
  setColor(colors, 3, c1);
  for (let i = 0; i < 3; i++) {
    const a = colors[i]!,
      b = colors[i + 3]!;
    colors[i + 6] = c0 > c1 || dxt5 ? (2 * a + b) / 3 : (a + b) / 2;
    colors[i + 9] = c0 > c1 || dxt5 ? (a + 2 * b) / 3 : 0;
  }
  const indices = reader.view.getUint32(pos + 4, true);
  for (let y = 0; y < 4; y++)
    for (let x = 0; x < 4; x++) {
      const c = 3 * ((indices >>> (2 * (y * 4 + x))) & 3);
      if (bx * 4 + x >= reader.output.width || by * 4 + y >= reader.output.height) continue;
      const p = ((by * 4 + y) * reader.output.width + bx * 4 + x) * 4;
      reader.output.rgba[p] = colors[c]!;
      reader.output.rgba[p + 1] = colors[c + 1]!;
      reader.output.rgba[p + 2] = colors[c + 2]!;
      reader.output.rgba[p + 3] = 255;
    }
}

// BC3 stores sixteen 3-bit indices in two little-endian 24-bit rows of eight.
function decodeAlpha(reader: DdsReader, bx: number, by: number, block: { pos: number; palette: Uint8Array }) {
  const { bytes, output } = reader;
  const { pos, palette } = block;
  const a = bytes[pos]!;
  const b = bytes[pos + 1]!;
  palette[0] = a;
  palette[1] = b;
  const steps = a > b ? 7 : 5;
  for (let i = 1; i < steps; i++) palette[i + 1] = Math.round(((steps - i) * a + i * b) / steps);
  if (a <= b) {
    palette[6] = 0;
    palette[7] = 255;
  }
  for (let row = 0; row < 4; row++) {
    const y = by * 4 + row;
    if (y >= output.height) break;
    const start = pos + 2 + (row >> 1) * 3;
    let bits = reader.view.getUint32(start, true) >>> ((row & 1) * 12);
    for (let x = bx * 4; x < Math.min(output.width, bx * 4 + 4); x++, bits >>>= 3)
      output.rgba[(y * output.width + x) * 4 + 3] = palette[bits & 7]!;
  }
}

function decodeCompressed(reader: DdsReader, dxt5: boolean, preserveAlpha: boolean) {
  const blockSize = dxt5 ? 16 : 8;
  const columns = Math.ceil(reader.output.width / 4),
    rows = Math.ceil(reader.output.height / 4);
  if (columns * rows * blockSize > reader.bytes.length - 128) throw new Error("Truncated DDS pixels");
  const settings = { pos: 0, dxt5, colors: new Uint8Array(12) };
  const alpha = dxt5 && preserveAlpha ? { pos: 0, palette: new Uint8Array(8) } : null;
  for (let by = 0; by < rows; by++)
    for (let bx = 0; bx < columns; bx++) {
      settings.pos = 128 + (by * columns + bx) * blockSize + (dxt5 ? 8 : 0);
      decodeBlock(reader, bx, by, settings);
      if (alpha) {
        alpha.pos = settings.pos - 8;
        decodeAlpha(reader, bx, by, alpha);
      }
    }
}

function channelDecoder(mask: number) {
  if (!mask) return (_value: number) => 0;
  const shift = 31 - Math.clz32((mask & -mask) >>> 0);
  const max = mask >>> shift;
  return (value: number) => Math.round((((value & mask) >>> shift) * 255) / max);
}

function validateRawFormat(view: DataView, format: { fourCC: number; flags: number; bits: number }) {
  const { fourCC, flags, bits } = format;
  if (fourCC !== 0 || ![8, 16, 24, 32].includes(bits) || !(flags & (0x40 | 0x20000)))
    throw new Error("Unsupported DDS pixel format");
  const masks = [view.getUint32(92, true), view.getUint32(96, true), view.getUint32(100, true)];
  const luminance = (flags & 0x20000) !== 0;
  if (!masks[0] || (!luminance && (!masks[1] || !masks[2]))) throw new Error("Invalid DDS channel masks");
  return { masks, luminance };
}

function decodeRaw(reader: DdsReader, format: { fourCC: number; flags: number; bits: number }) {
  const { bytes, view, output } = reader;
  const { masks, luminance } = validateRawFormat(view, format);
  const channels = masks.map(channelDecoder);
  const pixelBytes = format.bits / 8;
  const minimumPitch = output.width * pixelBytes;
  const pitch = (view.getUint32(8, true) & 8) !== 0 ? view.getUint32(20, true) : minimumPitch;
  if (pitch < minimumPitch || pitch * (output.height - 1) + minimumPitch > bytes.length - 128)
    throw new Error("Truncated DDS pixels");
  const rgb = [0, 0, 0];
  for (let y = 0; y < output.height; y++)
    for (let x = 0; x < output.width; x++) {
      const pos = 128 + y * pitch + x * pixelBytes;
      let value = 0;
      for (let i = 0; i < pixelBytes; i++) value |= bytes[pos + i]! << (8 * i);
      rgb[0] = channels[0]!(value);
      rgb[1] = luminance ? rgb[0] : channels[1]!(value);
      rgb[2] = luminance ? rgb[0] : channels[2]!(value);
      writePixel(output, x, y, rgb);
    }
}

function validateDimensions(width: number, height: number) {
  if (!width || !height || width > 16384 || height > 16384 || width * height > 16777216)
    throw new Error("DDS dimensions exceed the decoding limit");
}

/** Most KN5 maps use alpha for surface properties, not coverage. */
export function decodeDds(bytes: Uint8Array, preserveDxt5Alpha = false): DecodedDds {
  if (bytes.length < 128) throw new Error("Truncated DDS header");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u32 = (offset: number) => view.getUint32(offset, true);
  if (u32(0) !== 0x20534444 || u32(4) !== 124 || u32(76) !== 32) throw new Error("Invalid DDS header");
  const height = u32(12),
    width = u32(16);
  validateDimensions(width, height);
  const fourCC = u32(84),
    flags = u32(80),
    bits = u32(88);
  const output = { width, height, rgba: new Uint8ClampedArray(width * height * 4) };
  const reader = { bytes, view, output };
  if (fourCC === 0x31545844 || fourCC === 0x35545844)
    decodeCompressed(reader, fourCC === 0x35545844, preserveDxt5Alpha);
  else decodeRaw(reader, { fourCC, flags, bits });
  return output;
}
