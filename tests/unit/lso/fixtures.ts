/** Published versions made by hand from boxes, and instances of them. */
import * as THREE from "three";
import { boundsOf, publishedContentHash } from "@/lib/lso/publication";
import { linkedSize, placedAtOrigin } from "@/lib/lso/placement";
import { PublishedVersion, type Dependency, type PublishedBody } from "@/lib/lso/types";
import type { WorkplaneShape } from "@/types/layerling";

export type Box = { at: [number, number, number]; size: [number, number, number]; color?: string; appearance?: "ok" | "unavailable"; geometry?: "ok" | "unavailable"; transparent?: boolean };

export const DOC_A = "11111111-1111-4111-8111-111111111111";
export const DOC_B = "22222222-2222-4222-8222-222222222222";
export const MASTER = "99999999-9999-4999-8999-999999999999";

/** `at` is the corner with the smallest numbers, in the linked document's frame. */
export async function version(boxes: Box[], options: { documentId?: string; revision?: number; design?: string; dependencies?: Dependency[]; ancestors?: string[] } = {}): Promise<PublishedVersion> {
  const positions: number[] = [];
  const normals: number[] = [];
  const colors: number[] = [];
  const bodies: PublishedBody[] = [];
  boxes.forEach((box, index) => {
    const geometry = new THREE.BoxGeometry(...box.size).translate(box.at[0] + box.size[0] / 2, box.at[1] + box.size[1] / 2, box.at[2] + box.size[2] / 2).toNonIndexed();
    const color = new THREE.Color(box.color ?? "#d41721");
    const first = positions.length / 3;
    positions.push(...geometry.getAttribute("position").array);
    normals.push(...geometry.getAttribute("normal").array);
    for (let corner = 0; corner < geometry.getAttribute("position").count; corner += 1) colors.push(color.r, color.g, color.b);
    bodies.push({ name: `Body ${index + 1}`, firstVertex: first, vertexCount: positions.length / 3 - first, color: box.color ?? "#d41721", geometry: box.geometry ?? "ok", appearance: box.appearance ?? "ok", ...(box.transparent ? { transparent: true as const } : {}) });
  });
  const revisionId = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
  const extent = boundsOf(positions);
  const origin: [number, number, number] = [0, 1, 2].map((axis) => (extent.min[axis] + extent.max[axis]) / 2) as [number, number, number];
  const geometry = { positions: Float32Array.from(positions, (value, index) => value - origin[index % 3]), normals: Float32Array.from(normals) };
  const appearance = Float32Array.from(colors);
  const hash = await publishedContentHash(geometry, appearance, bodies, origin);
  return new PublishedVersion(
    {
      documentId: options.documentId ?? DOC_A,
      revisionId: revisionId(options.revision ?? 1),
      // As if saved one revision after another, unless the test says otherwise.
      ancestors: options.ancestors ?? Array.from({ length: (options.revision ?? 1) - 1 }, (_, index) => revisionId((options.revision ?? 1) - 1 - index)),
      designContentHash: (options.design ?? hash).padStart(64, "0"),
      publishedContentHash: hash,
      bodies,
      dependencies: options.dependencies ?? [],
      bounds: boundsOf(geometry.positions, origin),
      origin,
      algorithm: "test",
    },
    geometry,
    appearance,
  );
}

let next = 0;
export type Instance = Partial<WorkplaneShape> & { scale?: number; origin?: [number, number, number]; link?: string };

/** The link key a test instance gets when it does not name one: one per linked document. */
export const linkOf = (accepted: PublishedVersion) => `link-to-${accepted.documentId}`;

/** An instance whose linked document's origin appears at `origin`. */
export function instance(accepted: PublishedVersion, options: Instance = {}): WorkplaneShape {
  const { scale = 1, origin = [0, 0, 0], link = linkOf(accepted), ...rest } = options;
  const linked = { link, version: accepted, scale };
  const base = { id: `link-${(next += 1)}`, name: "Window", kind: "linked", color: "#808080", x: 0, z: 0, elevation: 0, rotation: 0, ...linkedSize(linked), ...rest, linked } as WorkplaneShape;
  return { ...base, ...placedAtOrigin(base, linked, { x: origin[0], y: origin[1], z: origin[2] }) };
}
