/**
 * RESEARCH PROTOTYPE (LSO): the compiled representation a saved document would publish for documents that link it.
 *
 * It is what the source DISPLAYS: every visible solid top-level object is built by the viewport's own builder, its surfaces
 * are baked into the document's frame, and their colours recorded. No hierarchy, history or modelling data survives. One
 * body per top-level object is kept as a range, so disconnected bodies stay separate triangles and can be told apart.
 */
import * as THREE from "three";
import type { WorkplaneShape } from "@/types/layerling";

export type PublishedBody = { name: string; firstTriangle: number; triangleCount: number; color: string; multicolor: boolean };

export type Publication = {
  /** Triangle soup, 9 numbers a triangle, centred on x and z, standing on y = 0. Float64 in the file: exports need it. */
  positions: Float64Array;
  normals: Float32Array;
  /** Linear RGB per corner, 3 bytes. */
  colors: Uint8Array;
  width: number;
  depth: number;
  height: number;
  /** Where the content's centre and foot stood in the source document. */
  origin: { x: number; y: number; z: number };
  bodies: PublishedBody[];
};

export type ShapeBuilder = { create: (shape: WorkplaneShape) => THREE.Object3D; dispose: (object: THREE.Object3D) => void };

export function compilePublication(roots: readonly WorkplaneShape[], builder: ShapeBuilder): Publication {
  const positions: number[] = [];
  const normals: number[] = [];
  const colors: number[] = [];
  const bodies: PublishedBody[] = [];
  const corner = new THREE.Vector3();
  const normal = new THREE.Vector3();
  const tint = new THREE.Color();
  for (const shape of roots) {
    if (shape.hidden || shape.hole) continue;
    const object = builder.create(shape);
    object.updateMatrixWorld(true);
    const firstTriangle = positions.length / 9;
    object.traverse((node) => {
      if (!(node instanceof THREE.Mesh) || !node.visible || !node.userData.shapeSurface) return;
      const source = node.geometry as THREE.BufferGeometry;
      const position = source.getAttribute("position");
      if (!position) return;
      const sourceNormal = source.getAttribute("normal");
      const vertexColor = source.getAttribute("color");
      const materials = Array.isArray(node.material) ? node.material : [node.material];
      const ranges = Array.isArray(node.material) && source.groups.length ? source.groups : [{ start: 0, count: source.index ? source.index.count : position.count, materialIndex: 0 }];
      const normalMatrix = new THREE.Matrix3().getNormalMatrix(node.matrixWorld);
      const mirrored = node.matrixWorld.determinant() < 0;
      for (const range of ranges) {
        const material = materials[range.materialIndex ?? 0] as THREE.MeshStandardMaterial;
        const useVertex = Boolean(vertexColor) && material.vertexColors === true;
        const end = Math.min(range.start + range.count, source.index ? source.index.count : position.count);
        for (let first = range.start; first + 2 < end; first += 3) {
          // A mirrored object's triangles are wound back, so the soup is consistently outward.
          for (const step of mirrored ? [0, 2, 1] : [0, 1, 2]) {
            const at = source.index ? source.index.getX(first + step) : first + step;
            corner.fromBufferAttribute(position as THREE.BufferAttribute, at).applyMatrix4(node.matrixWorld);
            positions.push(corner.x, corner.y, corner.z);
            if (sourceNormal) normal.fromBufferAttribute(sourceNormal as THREE.BufferAttribute, at).applyMatrix3(normalMatrix).normalize();
            else normal.set(0, 1, 0);
            normals.push(normal.x, normal.y, normal.z);
            if (useVertex) tint.fromBufferAttribute(vertexColor as THREE.BufferAttribute, at);
            else tint.copy(material.color);
            colors.push(Math.round(tint.r * 255), Math.round(tint.g * 255), Math.round(tint.b * 255));
          }
        }
      }
    });
    builder.dispose(object);
    const triangleCount = positions.length / 9 - firstTriangle;
    if (triangleCount) bodies.push({ name: shape.name, firstTriangle, triangleCount, color: shape.color, multicolor: Boolean(shape.multicolor) });
  }
  const box = new THREE.Box3();
  for (let index = 0; index < positions.length; index += 3) box.expandByPoint(corner.set(positions[index], positions[index + 1], positions[index + 2]));
  const origin = box.isEmpty() ? { x: 0, y: 0, z: 0 } : { x: (box.min.x + box.max.x) / 2, y: box.min.y, z: (box.min.z + box.max.z) / 2 };
  for (let index = 0; index < positions.length; index += 3) {
    positions[index] -= origin.x;
    positions[index + 1] -= origin.y;
    positions[index + 2] -= origin.z;
  }
  const size = box.isEmpty() ? new THREE.Vector3() : box.getSize(new THREE.Vector3());
  return { positions: Float64Array.from(positions), normals: Float32Array.from(normals), colors: Uint8Array.from(colors), width: size.x, depth: size.z, height: size.y, origin, bodies };
}

/** The file form: a JSON header, then positions, normals and colours, each starting on an 8-byte boundary. */
export function encodePublication(publication: Publication): Uint8Array {
  const { positions, normals, colors, ...header } = publication;
  const json = new TextEncoder().encode(JSON.stringify({ schema: "hundchen.published/research-1", vertices: positions.length / 3, ...header }));
  const pad = (n: number) => Math.ceil(n / 8) * 8;
  const start = pad(8 + json.byteLength);
  const out = new Uint8Array(start + positions.byteLength + pad(normals.byteLength) + colors.byteLength);
  new DataView(out.buffer).setUint32(0, json.byteLength, true);
  out.set(json, 8);
  out.set(new Uint8Array(positions.buffer, positions.byteOffset, positions.byteLength), start);
  out.set(new Uint8Array(normals.buffer, normals.byteOffset, normals.byteLength), start + positions.byteLength);
  out.set(colors, start + positions.byteLength + pad(normals.byteLength));
  return out;
}

export function decodePublication(bytes: Uint8Array): Publication {
  const fail = () => {
    throw new Error("Not a readable publication");
  };
  if (bytes.byteLength < 8) fail();
  const length = new DataView(bytes.buffer, bytes.byteOffset, 4).getUint32(0, true);
  if (8 + length > bytes.byteLength) fail();
  const header = JSON.parse(new TextDecoder().decode(bytes.subarray(8, 8 + length)));
  const { schema, vertices, ...rest } = header;
  if (schema !== "hundchen.published/research-1" || !Number.isInteger(vertices) || vertices < 0 || vertices % 3) fail();
  const pad = (n: number) => Math.ceil(n / 8) * 8;
  const start = pad(8 + length);
  if (start + vertices * 24 + pad(vertices * 12) + vertices * 3 !== bytes.byteLength) fail();
  const copy = bytes.slice().buffer;
  return { ...rest, positions: new Float64Array(copy, start, vertices * 3), normals: new Float32Array(copy, start + vertices * 24, vertices * 3), colors: new Uint8Array(copy, start + vertices * 24 + pad(vertices * 12), vertices * 3) };
}

const hex = (buffer: ArrayBuffer) => [...new Uint8Array(buffer)].map((byte) => byte.toString(16).padStart(2, "0")).join("");

/**
 * What linked copies would show, and nothing else: the triangles in the SOURCE document's frame (to a nanometre), their
 * normals, colours and body ranges. No names, ids or paths, so renaming a source or copying it changes nothing.
 */
export async function publishedContentHash(publication: Publication): Promise<string> {
  const { positions, normals, colors, origin, bodies } = publication;
  const placed = new Float64Array(positions.length);
  const shift = [origin.x, origin.y, origin.z];
  for (let index = 0; index < positions.length; index += 1) placed[index] = Math.round((positions[index] + shift[index % 3]) * 1e6) || 0;
  const turned = new Int16Array(normals.length);
  for (let index = 0; index < normals.length; index += 1) turned[index] = Math.round(normals[index] * 32000) || 0;
  const parts = [new Uint8Array(placed.buffer), new Uint8Array(turned.buffer), colors, new TextEncoder().encode(JSON.stringify(bodies.map((body) => [body.firstTriangle, body.triangleCount, body.color, body.multicolor])))];
  const digests: string[] = [];
  for (const part of parts) digests.push(hex(await crypto.subtle.digest("SHA-256", part as Uint8Array<ArrayBuffer>)));
  return hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(digests.join(":"))));
}
