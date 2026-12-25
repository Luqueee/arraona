import { BufferGeometry, Float32BufferAttribute, Matrix4, Mesh, Quaternion, Vector3, type Group } from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";

/** Expand vertex formats that cannot be represented by aligned GPU attributes. */
function alignAttributes(geometry: BufferGeometry) {
  for (const [name, attribute] of Object.entries(geometry.attributes)) {
    if ((attribute.itemSize * attribute.array.BYTES_PER_ELEMENT) % 4 === 0) continue;
    const values = new Float32Array(attribute.count * attribute.itemSize);
    for (let i = 0; i < attribute.count; i++) {
      for (let component = 0; component < attribute.itemSize; component++) {
        values[i * attribute.itemSize + component] = attribute.getComponent(i, component);
      }
    }
    geometry.setAttribute(name, new Float32BufferAttribute(values, attribute.itemSize));
  }
}

/** Collect named meshes from a loaded scene. */
export function collect(root: Group): Map<string, Mesh<BufferGeometry>> {
  const meshes = new Map<string, Mesh<BufferGeometry>>();
  root.traverse((node) => {
    if (node instanceof Mesh) {
      alignAttributes(node.geometry);
      meshes.set(node.name, node as Mesh<BufferGeometry>);
    }
  });
  return meshes;
}

/** Two upright cards and a horizontal crown card, with distinct UV ranges. */
export function crossedCards(): BufferGeometry {
  const geometry = new BufferGeometry();
  geometry.setAttribute(
    "position",
    new Float32BufferAttribute(
      [
        -0.5, 0, 0, 0.5, 0, 0, 0.5, 1, 0, -0.5, 1, 0, 0, 0, 0.5, 0, 0, -0.5, 0, 1, -0.5, 0, 1, 0.5, -0.5, 0.62, 0.5,
        0.5, 0.62, 0.5, 0.5, 0.62, -0.5, -0.5, 0.62, -0.5,
      ],
      3,
    ),
  );
  geometry.setAttribute(
    "normal",
    new Float32BufferAttribute(
      [0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0],
      3,
    ),
  );
  geometry.setAttribute(
    "uv",
    new Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 1, 2, 0, 3, 0, 3, 1, 2, 1, 4, 0, 5, 0, 5, 1, 4, 1], 2),
  );
  geometry.setIndex([0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7, 8, 9, 10, 8, 10, 11]);
  return geometry;
}

const UP = new Vector3(0, 1, 0);
export const matrix = new Matrix4();
export const spin = new Matrix4();
export const axis = new Vector3();
const quaternion = new Quaternion();

/** The matrix of a copy that stands upright again, without its place. */
export function upright(matrices: Float32Array, i: number): Matrix4 {
  matrix.fromArray(matrices, i * 16).setPosition(0, 0, 0);
  axis.setFromMatrixColumn(matrix, 1).normalize();
  // It leant over a level axis, so the shortest way back undoes just that.
  return matrix.premultiply(spin.makeRotationFromQuaternion(quaternion.setFromUnitVectors(axis, UP)));
}

/** Retain the lamp's paint and emissive lens, extending the arm but not the luminaire. */
export function twinLamp(source: BufferGeometry) {
  const post = source.clone();
  const p = post.getAttribute("position");
  for (let i = 0; i < p.count; i++) {
    const y = p.getY(i);
    const reach = -p.getZ(i);
    p.setY(i, y * 1.45 + Math.min(1, Math.max(0, (y - 5.35) / 0.31)) * 1.2);
    p.setZ(i, -reach - Math.min(1, Math.max(0, (reach - 0.04) / 0.74)) * 2.1);
  }
  post.computeVertexNormals();
  const arm = post.clone().rotateY(Math.PI);
  const index = post.index!;
  const upper: number[] = [];
  for (let i = 0; i < index.count; i += 3) {
    const a = index.getX(i),
      b = index.getX(i + 1),
      c = index.getX(i + 2);
    if (Math.min(p.getY(a), p.getY(b), p.getY(c)) > 7.6) upper.push(a, b, c);
  }
  arm.setIndex(upper);
  return mergeGeometries([post, arm]);
}
