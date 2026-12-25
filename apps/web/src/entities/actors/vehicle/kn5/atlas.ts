import { decodeDds } from "./dds";

export const ATLAS_SIZE = 4096;
const PADDING = 5;

function jpegDimensions(bytes: Uint8Array, view: DataView): [number, number] {
  let offset = 2;
  while (offset + 4 <= bytes.length) {
    if (bytes[offset++] !== 0xff) break;
    while (bytes[offset] === 0xff) offset++;
    const marker = bytes[offset++];
    if (marker === undefined || isJpegEnd(marker)) break;
    if (isJpegStandalone(marker)) continue;
    if (offset + 2 > bytes.length) break;
    const length = view.getUint16(offset);
    if (!validJpegSegment(length, offset, bytes.length)) break;
    if (isJpegFrame(marker, length)) return [view.getUint16(offset + 5), view.getUint16(offset + 3)];
    offset += length;
  }
  return [0, 0];
}

function validJpegSegment(length: number, offset: number, bytesLength: number): boolean {
  return length >= 2 && offset + length <= bytesLength;
}

function isJpegEnd(marker: number): boolean {
  return marker === 0xda || marker === 0xd9;
}

function isJpegStandalone(marker: number): boolean {
  return marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7);
}

function isJpegFrame(marker: number, length: number): boolean {
  return (
    length >= 7 &&
    ((marker >= 0xc0 && marker <= 0xc3) ||
      (marker >= 0xc5 && marker <= 0xc7) ||
      (marker >= 0xc9 && marker <= 0xcb) ||
      (marker >= 0xcd && marker <= 0xcf))
  );
}

function imageDimensions(bytes: Uint8Array): [number, number] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (
    bytes.length >= 24 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    view.getUint32(4) === 0x0d0a1a0a &&
    view.getUint32(12) === 0x49484452
  ) {
    return [view.getUint32(16), view.getUint32(20)];
  }
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return jpegDimensions(bytes, view);
  return [0, 0];
}

function isDds(bytes: Uint8Array): boolean {
  return bytes.length >= 4 && bytes[0] === 68 && bytes[1] === 68 && bytes[2] === 83 && bytes[3] === 32;
}

async function loadTexture(bytes: Uint8Array<ArrayBuffer>, masked: boolean): Promise<ImageBitmap> {
  if (isDds(bytes)) {
    const decoded = decodeDds(bytes, masked);
    const source = new OffscreenCanvas(decoded.width, decoded.height);
    const sourceContext = source.getContext("2d");
    if (!sourceContext) throw new Error("Cannot create DDS canvas");
    sourceContext.putImageData(new ImageData(decoded.rgba, decoded.width, decoded.height), 0, 0);
    return source.transferToImageBitmap();
  }
  // Inspect dimensions before asking the browser to allocate the decoded image.
  const [width, height] = imageDimensions(bytes);
  if (!width || !height || width > 16384 || height > 16384 || width * height > 16777216)
    throw new Error("Unsupported image or image dimensions exceed the decoding limit");
  return createImageBitmap(new Blob([bytes]));
}

type Tile = { x: number; y: number; width: number; height: number };

function drawTile(context: OffscreenCanvasRenderingContext2D, image: ImageBitmap, tile: Tile) {
  const { x, y, width, height } = tile;
  const canvas = context.canvas;
  const right = x + width;
  const bottom = y + height;
  const padded = height + 2 * PADDING;
  context.drawImage(image, x, y, width, height);
  context.drawImage(canvas, x, y, width, 1, x, y - PADDING, width, PADDING);
  context.drawImage(canvas, x, bottom - 1, width, 1, x, bottom, width, PADDING);
  context.drawImage(canvas, x, y - PADDING, 1, padded, x - PADDING, y - PADDING, PADDING, padded);
  context.drawImage(canvas, right - 1, y - PADDING, 1, padded, right, y - PADDING, PADDING, padded);
}

function dimensions(bytes: Uint8Array) {
  if (!isDds(bytes)) return imageDimensions(bytes);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return [view.getUint32(16, true), view.getUint32(12, true)] as const;
}

// Pack tallest first. Cap large maps before shrinking small labels and preserve each aspect ratio.
function layout(textures: Map<string, Uint8Array>, names: readonly string[]) {
  const sizes = names.map((name, index) => {
    const bytes = textures.get(name);
    if (!bytes) throw new Error(`Missing atlas texture: ${name}`);
    const [width, height] = dimensions(bytes);
    if (!width || !height) throw new Error(`Invalid atlas texture: ${name}`);
    return { index, width, height };
  });
  const tiles = names.map(() => ({ x: 0, y: 0, width: 0, height: 0 }));
  for (let limit = ATLAS_SIZE - 2 * PADDING; limit > 0; limit = Math.floor(limit * 0.92)) {
    for (const { index, width, height } of sizes) {
      const scale = Math.min(1, limit / Math.max(width, height));
      const tile = tiles[index]!;
      tile.width = Math.max(1, Math.round(width * scale));
      tile.height = Math.max(1, Math.round(height * scale));
    }
    sizes.sort((a, b) => tiles[b.index]!.height - tiles[a.index]!.height);
    if (pack(sizes, tiles)) return tiles;
  }
  throw new Error("Too many textures for the atlas");
}

function pack(order: { index: number }[], tiles: Tile[]) {
  let x = PADDING;
  let y = PADDING;
  let row = 0;
  for (const { index } of order) {
    const tile = tiles[index]!;
    if (x + tile.width + PADDING > ATLAS_SIZE) {
      x = PADDING;
      y += row + 2 * PADDING;
      row = 0;
    }
    if (y + tile.height + PADDING > ATLAS_SIZE) return false;
    tile.x = x;
    tile.y = y;
    x += tile.width + 2 * PADDING;
    row = Math.max(row, tile.height);
  }
  return true;
}

export async function makeAtlas(
  textures: Map<string, Uint8Array<ArrayBuffer>>,
  names: readonly string[],
  maskedTexture?: string,
) {
  const tiles = layout(textures, names);
  const canvas = new OffscreenCanvas(ATLAS_SIZE, ATLAS_SIZE);
  const context = canvas.getContext("2d", { alpha: false });
  if (!context) throw new Error("Cannot create atlas canvas");
  context.fillStyle = "black";
  context.fillRect(0, 0, ATLAS_SIZE, ATLAS_SIZE);
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = "high";
  for (let i = 0; i < names.length; i++) {
    const name = names[i]!;
    const image = await loadTexture(textures.get(name)!, name === maskedTexture);
    try {
      drawTile(context, image, tiles[i]!);
    } finally {
      image.close();
    }
  }
  return { atlas: canvas.transferToImageBitmap(), tiles };
}
