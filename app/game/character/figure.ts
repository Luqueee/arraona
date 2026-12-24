import {
  type AnimationAction,
  AnimationMixer,
  type Bone,
  Group,
  LoopRepeat,
  Matrix4,
  Mesh,
  type Object3D,
  Quaternion,
  Sphere,
  SkinnedMesh,
  Vector3,
} from "three";
import type { GLTF } from "three/addons/loaders/GLTFLoader.js";
import { clone } from "three/addons/utils/SkeletonUtils.js";
import { acquireSurfaces } from "./surfaces";

export type ClipName = "idle" | "walk" | "run" | "air" | "drive";

/** What the clips were made for on this body (tools/character/clips.py): contacts under the shoes in the rest pose
 * and ground speeds. */
export interface Build {
  sole: { x: number; heel: { y: number; z: number }; ball: { y: number; z: number } };
  walkSpeed: number;
  runSpeed: number;
}

/** The protagonist's, whose model does not carry them. */
const NURIA: Build = {
  sole: { x: 0.176, heel: { y: 0.0173, z: 0 }, ball: { y: 0, z: -0.14 } },
  walkSpeed: 1.5,
  runSpeed: 5.2,
};

function buildOf(scene: Object3D): Build {
  let build = NURIA;
  scene.traverse(({ userData }) => {
    const soles = userData.soles as number[] | undefined;
    const speeds = userData.speeds as number[] | undefined;
    if (!soles || !speeds) return;
    const [x, heelY, heelZ, ballY, ballZ] = soles as [number, number, number, number, number];
    const [walkSpeed, runSpeed] = speeds as [number, number];
    build = { sole: { x, heel: { y: heelY, z: heelZ }, ball: { y: ballY, z: ballZ } }, walkSpeed, runSpeed };
  });
  return build;
}

/** One posable copy of a person. Geometry, textures and materials are shared between copies. */
export class Figure {
  readonly root = new Group();
  readonly textures;
  readonly mixer: AnimationMixer;
  readonly build: Build;
  /** Everything that would block the view from inside the head. */
  readonly headParts: Object3D[] = [];
  private readonly model: Object3D;
  private readonly actions = new Map<ClipName, AnimationAction>();
  private readonly releaseSurfaces: () => void;

  constructor(gltf: GLTF, clips: ClipName[]) {
    this.build = buildOf(gltf.scene);
    this.model = clone(gltf.scene);
    this.root.add(this.model);
    const surfaces = acquireSurfaces(gltf);
    this.textures = surfaces.textures;
    this.releaseSurfaces = surfaces.release;
    let first: SkinnedMesh | null = null;
    this.model.traverse((node) => {
      if (!(node instanceof Mesh)) return;
      const surface = surfaces.of(node.name);
      node.material = surface.material;
      node.castShadow = surface.shadow;
      node.receiveShadow = true;
      if (surface.head) this.headParts.push(node);
      if (!(node instanceof SkinnedMesh)) return;
      // The bind pose says little about where a limb ends up.
      node.boundingSphere = new Sphere(new Vector3(0, 0.6, 0), 1.6);
      if (first) node.bind(first.skeleton, node.bindMatrix);
      else first = node;
    });
    this.mixer = new AnimationMixer(this.model);
    for (const name of clips) {
      const clip = gltf.animations.find((a) => a.name === name);
      if (!clip) throw new Error(`the model has no clip "${name}"`);
      const action = this.mixer.clipAction(clip).setLoop(LoopRepeat, Infinity).play();
      action.setEffectiveWeight(0);
      this.actions.set(name, action);
    }
  }

  action(name: ClipName): AnimationAction {
    return this.actions.get(name)!;
  }

  bone(name: string): Bone {
    return this.model.getObjectByName(name) as Bone;
  }

  mesh(name: string): SkinnedMesh {
    const node = this.model.getObjectByName(name);
    if (!(node instanceof SkinnedMesh)) throw new Error(`the model has no skin "${name}"`);
    return node;
  }

  /** Where a bone is in the rest pose. */
  restPose(bone: Bone): Matrix4 {
    const { bones, boneInverses } = this.mesh("hands").skeleton;
    return new Matrix4().copy(boneInverses[bones.indexOf(bone)]!).invert();
  }

  /** Rotation of a bone against its parent in the rest pose. */
  restRotation(bone: Bone): Quaternion {
    const local = this.restPose(bone.parent as Bone)
      .invert()
      .multiply(this.restPose(bone));
    return new Quaternion().setFromRotationMatrix(local);
  }

  /** A point of the rest pose in the frame of the bone that carries it. */
  attach(bone: Bone, x: number, y: number, z: number): Vector3 {
    let point: Vector3 | null = null;
    this.model.traverse((node) => {
      if (point || !(node instanceof SkinnedMesh)) return;
      const index = node.skeleton.bones.indexOf(bone);
      if (index >= 0) point = new Vector3(x, y, z).applyMatrix4(node.skeleton.boneInverses[index]!);
    });
    if (!point) throw new Error(`the model: bone "${bone.name}" is not part of the skeleton`);
    return point;
  }

  dispose() {
    this.mixer.stopAllAction();
    this.mixer.uncacheRoot(this.model);
    this.model.traverse((node) => {
      if (node instanceof SkinnedMesh) node.skeleton.dispose();
    });
    this.releaseSurfaces();
  }
}

export function setWeight(action: AnimationAction, weight: number) {
  action.enabled = weight > 0.001;
  action.setEffectiveWeight(weight);
}
