/**
 * A linked instance taken apart into the bodies its source shows. Export and publication treat a document's bodies each
 * on their own (same colours are joined, a later body of another colour takes its room from an earlier one), so a linked
 * copy has to hand them its bodies one by one; as one lump they would pass through each other.
 */
import { PublishedVersion } from "@/lib/lso/types";
import type { WorkplaneShape } from "@/types/layerling";

const taken = new WeakMap<PublishedVersion, PublishedVersion[]>();

/** One version per body. Placement and size come from the whole version's bounds, so each stands where it did. */
function bodyVersions(version: PublishedVersion): PublishedVersion[] {
  let found = taken.get(version);
  if (!found) {
    const { positions, normals } = version.geometry;
    found = version.bodies.map((body, index) => {
      const [from, to] = [body.firstVertex * 3, (body.firstVertex + body.vertexCount) * 3];
      return new PublishedVersion(
        { ...version.record(), bodies: [{ ...body, firstVertex: 0 }], publishedContentHash: `${version.publishedContentHash}#${index}` },
        { positions: positions.subarray(from, to), normals: normals.subarray(from, to) },
        version.appearance.length ? version.appearance.subarray(from, to) : version.appearance,
      );
    });
    taken.set(version, found);
  }
  return found;
}

/**
 * The instance as its separate bodies, in the source's order, each in its own colour (or the instance's, when it does not
 * show the source's). Anything that is not a linked instance of several bodies comes back as it is. These are for reading
 * geometry out of; they never go into a document.
 */
export function linkedBodies(shape: WorkplaneShape): WorkplaneShape[] {
  if (!shape.linked || shape.linked.version.bodies.length < 2) return [shape];
  return bodyVersions(shape.linked.version).map((version) => ({
    ...shape,
    color: shape.multicolor === false ? shape.color : version.bodies[0].color,
    linked: { ...shape.linked!, version },
  }));
}
