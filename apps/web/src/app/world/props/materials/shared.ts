import type { IUniform } from "three";

/** Shared by every prop material; Props writes the values once per frame. */
export interface PropUniforms {
  [name: string]: IUniform<number>;
  uTime: IUniform<number>;
  /** 0 by day, 1 when street lamps are on. */
  uNight: IUniform<number>;
}
