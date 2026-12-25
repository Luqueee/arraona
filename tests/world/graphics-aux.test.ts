import { describe, expect, spyOn, test } from "bun:test";
import { graphicsHierarchy, validGraphicsHierarchy } from "@arraona/shared";
import { fingerprintMesh, loadGraphicsAux, matchingHierarchy } from "../../apps/web/src/app/world/ground/graphics-aux";
import type { Chunked } from "@arraona/engine";

const boxes = Float32Array.from([
  0, 0, 0, 1, 1, 1, 1, 0, 0, 2, 1, 1, 2, 0, 0, 3, 1, 1, 3, 0, 0, 4, 1, 1, 4, 0, 0, 5, 1, 1,
]);
const mesh: Chunked = {
  attributes: [{ name: "position", array: Float32Array.from([0, 0, 0, 1, 0, 0, 0, 1, 0]), size: 3, normalized: false }],
  index: Uint32Array.from([0, 1, 2]),
  ranges: Uint32Array.from([0, 3]),
  boxes,
};

describe("optional graphics hierarchy", () => {
  test("ignores missing and incompatible cell derivatives", async () => {
    const fetch = spyOn(globalThis, "fetch");
    try {
      fetch.mockResolvedValueOnce(new Response("", { status: 404 }));
      fetch.mockResolvedValueOnce(Response.json({ version: 2, cell: "0_0", meshes: {} }));
      fetch.mockResolvedValueOnce(Response.json({ version: 1, cell: "1_0", meshes: {} }));
      const signal = new AbortController().signal;
      expect(await loadGraphicsAux("0_0", signal)).toBeNull();
      expect(await loadGraphicsAux("0_0", signal)).toBeNull();
      expect(await loadGraphicsAux("0_0", signal)).toBeNull();
    } finally {
      fetch.mockRestore();
    }
  });

  test("covers each original piece and rejects unsafe bounds", () => {
    const nodes = graphicsHierarchy(boxes);
    expect(validGraphicsHierarchy(nodes, boxes)).toBe(true);
    nodes[0]!.bounds[3] = 0;
    expect(validGraphicsHierarchy(nodes, boxes)).toBe(false);
  });

  test("rejects stale geometry, missing pieces and cycles", async () => {
    const fingerprints = await fingerprintMesh(mesh);
    expect(fingerprints).not.toBeNull();
    const nodes = graphicsHierarchy(boxes);
    expect(matchingHierarchy({ fingerprints: fingerprints!, nodes }, fingerprints!, boxes)).toEqual(nodes);
    expect(matchingHierarchy({ fingerprints: ["stale"], nodes }, fingerprints!, boxes)).toBeNull();
    nodes[0]!.children.push(0);
    expect(matchingHierarchy({ fingerprints: fingerprints!, nodes }, fingerprints!, boxes)).toBeNull();
    const missing = graphicsHierarchy(boxes);
    missing[1]!.pieces.pop();
    expect(validGraphicsHierarchy(missing, boxes)).toBe(false);
  });
});
