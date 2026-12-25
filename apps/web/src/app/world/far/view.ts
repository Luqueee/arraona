import {
  type Group,
  type IUniform,
  LinearFilter,
  LinearMipmapLinearFilter,
  type Material,
  SRGBColorSpace,
  Texture,
  type WebGLRenderer,
} from "three";
import type { CellId } from "@arraona/shared";
import { type ChunkOptions, ChunkMesh } from "../chunk-mesh";
import type { Photo } from "../ground/materials/textures";
import type { PropsView } from "../props/view";
import type { Uploader } from "../upload";
import type { Far } from "~/shared/world";
import { createVolumeMaterial } from "./material";

const PHOTO_URL = "/world/far.webp";

/** Beyond this the haze hides everything, even from high above, metres. */
const VISIBLE = 5000;

/** The whole map in simple shapes. It steps back cell by cell where the detailed city stands. */
export class FarView {
  private ground: ChunkMesh | null = null;
  private volumes: ChunkMesh | null = null;
  private far: Far | null = null;
  private readonly cancelUploads: (() => void)[] = [];
  private readonly material: Material;
  /** Cells that are there in detail. */
  private readonly detailed = new Set<CellId>();

  private constructor(
    private readonly parent: Group,
    private readonly land: ChunkOptions,
    private readonly props: PropsView,
    private readonly texture: Texture<ImageBitmap>,
    private readonly photo: Photo,
    material: Material,
  ) {
    this.material = material;
  }

  /** land: how to draw ground with the photograph on it. */
  static async load(
    gl: WebGLRenderer,
    parent: Group,
    land: ChunkOptions,
    photo: Photo,
    props: PropsView,
    night: IUniform<number>,
  ) {
    const response = await fetch(PHOTO_URL);
    if (!response.ok) throw new Error(`${PHOTO_URL}: HTTP ${response.status}`);
    const image = await createImageBitmap(await response.blob(), {
      imageOrientation: "flipY",
      premultiplyAlpha: "none",
      colorSpaceConversion: "none",
    });
    const texture = new Texture(image);
    texture.flipY = false;
    texture.colorSpace = SRGBColorSpace;
    texture.minFilter = LinearMipmapLinearFilter;
    texture.magFilter = LinearFilter;
    texture.anisotropy = 8;
    texture.needsUpdate = true;
    gl.initTexture(texture);
    photo.map.value = texture;
    const webgpu = (gl as WebGLRenderer & { isWebGPURenderer?: boolean }).isWebGPURenderer === true;
    // Keep the node-material backend out of the default WebGL path.
    const material = webgpu
      ? (await import("./material-webgpu")).createVolumeNodeMaterial(night)
      : createVolumeMaterial(night);
    return new FarView(parent, land, props, texture, photo, material);
  }

  get options(): ChunkOptions {
    return { material: this.material, drawn: VISIBLE };
  }

  show(far: Far, uploader: Uploader) {
    this.far = far;
    const { x0, z0, step, columns, rows } = far.terrain;
    this.photo.frame.value.set(x0, z0, (columns - 1) * step, (rows - 1) * step);
    this.cancelUploads.push(
      uploader.add(far.ground, (geometry) => {
        this.ground = this.place(new ChunkMesh(geometry, far.ground, this.land));
      }),
      uploader.add(far.buildings, (geometry) => {
        this.volumes = this.place(new ChunkMesh(geometry, far.buildings, this.options));
      }),
    );
    for (const [id, trees] of far.trees) if (!this.detailed.has(id)) this.props.addCards(trees);
  }

  private place(mesh: ChunkMesh): ChunkMesh {
    this.parent.add(mesh);
    mesh.updateMatrixWorld(true);
    this.sort();
    return mesh;
  }

  /** Steps back for a cell that is there in detail, or takes its place again. */
  setDetailed(id: CellId, detailed: boolean) {
    if (this.detailed.has(id) === detailed) return;
    if (detailed) this.detailed.add(id);
    else this.detailed.delete(id);
    const trees = this.far?.trees.get(id);
    if (trees && detailed) this.props.removeCards(trees);
    else if (trees) this.props.addCards(trees);
    this.sort();
  }

  private sort() {
    const { far } = this;
    if (!far) return;
    for (const [mesh, ids] of [
      [this.ground, far.groundIds],
      [this.volumes, far.buildingIds],
    ] as const) {
      if (!mesh) continue;
      mesh.hidden.clear();
      ids.forEach((id, i) => {
        if (this.detailed.has(id)) mesh.hidden.add(i);
      });
    }
  }

  dispose() {
    for (const cancel of this.cancelUploads) cancel();
    this.cancelUploads.length = 0;
    this.ground?.dispose();
    this.volumes?.dispose();
    this.material.dispose();
    this.texture.dispose();
    this.texture.image.close();
  }
}
