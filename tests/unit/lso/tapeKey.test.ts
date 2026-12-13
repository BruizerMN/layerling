/** RESEARCH (bottleneck fix): the tape's key worked out on demand is the key that was worked out on every draw. */
import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { createShapeObject, keyForTape, syncShapeObjectDimensions, tapeShapeTopologyKey, updateShapeObjectTransform } from "@/components/workplane/viewportShapeObjects";
import type { WorkplaneShape } from "@/types/layerling";
import { primitive } from "../groupIntegrity/support";

const group = () => ({ ...primitive("g", "box", {}), groupedShapes: [primitive("a", "cylinder", { x: 4 }), primitive("b", "box", { hole: true })] }) as WorkplaneShape;

describe("the tape's shape key", () => {
  it("is the same value, on the built object, after a move and after a resize, and through a clone", () => {
    const shape = group();
    const object = createShapeObject(shape, false, undefined, false);
    expect(object.userData.tapeTopologyKey).toBe(tapeShapeTopologyKey(shape));
    const moved = { ...shape, x: 30, rotation: 45 };
    updateShapeObjectTransform(object, moved);
    expect(object.userData.tapeTopologyKey).toBe(tapeShapeTopologyKey(moved));
    const resized = { ...moved, width: 60 };
    syncShapeObjectDimensions(object, resized);
    expect(object.userData.tapeTopologyKey).toBe(tapeShapeTopologyKey(resized));
    const copy = new THREE.Object3D();
    keyForTape(copy, resized);
    expect(copy.clone().userData.tapeTopologyKey).toBe(tapeShapeTopologyKey(resized));
  });
  it("is not worked out until it is asked for", () => {
    let reads = 0;
    const shape = new Proxy(group(), { get: (target, key) => { if (key === "cadBrep") reads += 1; return Reflect.get(target, key); } });
    const object = new THREE.Object3D();
    keyForTape(object, shape);
    expect(reads).toBe(0);
    void object.userData.tapeTopologyKey;
    void object.userData.tapeTopologyKey;
    expect(reads).toBeGreaterThan(0);
    const once = reads;
    void object.userData.tapeTopologyKey;
    expect(reads).toBe(once);
  });
});
