import { describe, expect, test } from "bun:test";
import { decodeDds } from "../../apps/web/src/entities/actors/vehicle/kn5/dds";

function header(width: number, height: number, payload: number): Uint8Array<ArrayBuffer> {
  const data = new Uint8Array(128 + payload);
  const view = new DataView(data.buffer);
  view.setUint32(0, 0x20534444, true);
  view.setUint32(4, 124, true);
  view.setUint32(12, height, true);
  view.setUint32(16, width, true);
  view.setUint32(76, 32, true);
  return data;
}

describe("DDS decoding", () => {
  test("decodes clipped DXT1 blocks and their transparent color as black RGB", () => {
    const data = header(2, 1, 8);
    const view = new DataView(data.buffer);
    view.setUint32(84, 0x31545844, true);
    view.setUint16(128, 0xf800, true);
    view.setUint16(130, 0xffff, true);
    view.setUint32(132, 12, true);
    expect([...decodeDds(data).rgba]).toEqual([255, 0, 0, 255, 0, 0, 0, 255]);
  });

  test("keeps DXT5 dial markings and masks their background without changing opaque maps", () => {
    const data = header(4, 4, 16);
    const view = new DataView(data.buffer);
    view.setUint32(84, 0x35545844, true);
    view.setUint16(136, 0xffff, true);
    data.set([0, 200, 0b11010000, 0b00001111, 0, 0, 0, 0xe0], 128);
    const alpha = () => decodeDds(data, true).rgba.filter((_, i) => i % 4 === 3);
    expect([...alpha().slice(0, 4)]).toEqual([0, 40, 255, 255]);
    expect(alpha()[15]).toBe(255);
    expect([...decodeDds(data).rgba.slice(0, 4)]).toEqual([255, 255, 255, 255]);
    data.set([210, 0], 128);
    expect([...alpha().slice(0, 4)]).toEqual([210, 180, 30, 30]);
  });

  test("decodes luminance with alpha and padded rows", () => {
    const data = header(1, 2, 6);
    const view = new DataView(data.buffer);
    view.setUint32(8, 8, true);
    view.setUint32(20, 4, true);
    view.setUint32(80, 0x20001, true);
    view.setUint32(88, 16, true);
    view.setUint32(92, 0xff, true);
    view.setUint32(104, 0xff00, true);
    data[128] = 50;
    data[132] = 200;
    expect([...decodeDds(data).rgba]).toEqual([50, 50, 50, 255, 200, 200, 200, 255]);
  });

  test("rejects truncated blocks and excessive dimensions", () => {
    const data = header(4, 4, 7);
    new DataView(data.buffer).setUint32(84, 0x35545844, true);
    expect(() => decodeDds(data)).toThrow("Truncated DDS pixels");
    const huge = header(16384, 16384, 0);
    expect(() => decodeDds(huge)).toThrow("dimensions");
  });
});
