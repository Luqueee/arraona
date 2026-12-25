import type { DataTexture } from "three";

/** What BatchedMesh keeps for the renderer: one draw call for a list of index ranges. */
export interface MultiDraw {
  _multiDrawStarts: Int32Array;
  _multiDrawCounts: Int32Array;
  _multiDrawCount: number;
  _visibilityChanged: boolean;
  _multiDrawBytesPerElement: number;
  _mergedDrawStarts: Int32Array;
  _mergedDrawCounts: Int32Array;
  _mergedDrawInstanceCounts: Int32Array;
  _mergedDrawCount: number;
  _matricesTexture: DataTexture;
  _previousMatricesTexture: DataTexture | null;
  _indirectTexture: DataTexture;
}
