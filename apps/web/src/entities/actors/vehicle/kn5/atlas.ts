import { decodeDds } from "./dds";

export const ATLAS_SIZE = 4096;
export const PADDING = 5;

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

async function loadTexture(bytes: Uint8Array<ArrayBuffer>): Promise<ImageBitmap> {
  if (isDds(bytes)) {
    const decoded = decodeDds(bytes);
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

function drawTile(
  context: OffscreenCanvasRenderingContext2D,
  image: ImageBitmap,
  index: number,
  layout: { columns: number; tile: number; inner: number },
) {
  const { columns, tile, inner } = layout;
  const x = (index % columns) * tile + PADDING;
  const y = Math.floor(index / columns) * tile + PADDING;
  const canvas = context.canvas;
  context.drawImage(image, x, y, inner, inner);
  // Extend the resized edge pixels into the padding to avoid sampling seams.
  context.drawImage(canvas, x, y, inner, 1, x, y - PADDING, inner, PADDING);
  context.drawImage(canvas, x, y + inner - 1, inner, 1, x, y + inner, inner, PADDING);
  context.drawImage(canvas, x, y - PADDING, 1, tile, x - PADDING, y - PADDING, PADDING, tile);
  context.drawImage(canvas, x + inner - 1, y - PADDING, 1, tile, x + inner, y - PADDING, PADDING, tile);
}

export async function makeAtlas(
  textures: Map<string, Uint8Array<ArrayBuffer>>,
  names: readonly string[],
): Promise<ImageBitmap> {
  const canvas = new OffscreenCanvas(ATLAS_SIZE, ATLAS_SIZE);
  const context = canvas.getContext("2d", { alpha: false });
  if (!context) throw new Error("Cannot create atlas canvas");
  context.fillStyle = "black";
  context.fillRect(0, 0, ATLAS_SIZE, ATLAS_SIZE);
  if (names.length === 0) return canvas.transferToImageBitmap();
  const columns = Math.ceil(Math.sqrt(names.length));
  const tile = Math.floor(ATLAS_SIZE / columns);
  const inner = tile - 2 * PADDING;
  if (inner <= 0) throw new Error("Too many textures for the atlas");
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = "high";
  const layout = { columns, tile, inner };
  for (let i = 0; i < names.length; i++) {
    const bytes = textures.get(names[i]!);
    if (!bytes) throw new Error(`Missing atlas texture: ${names[i]}`);
    const image = await loadTexture(bytes);
    try {
      drawTile(context, image, i, layout);
    } finally {
      image.close();
    }
  }
  return canvas.transferToImageBitmap();
}
