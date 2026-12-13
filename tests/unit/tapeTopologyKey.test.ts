/**
 * The tape's key is made when the tape asks for it. It must be the key that would have been made when the object was drawn:
 * after moves and resizes, through clones, and when a font arrives between the draw and the question.
 */
import * as THREE from "three";
import { afterEach, describe, expect, it } from "vitest";
import { createShapeObject, keyForTape, syncShapeObjectDimensions, tapeShapeTopologyKey, updateShapeObjectTransform } from "@/components/workplane/viewportShapeObjects";
import { customFontRevision, customFontRevisionSnapshot, registerCustomFont, resetCustomFontsForTests } from "@/lib/textFonts";
import type { WorkplaneShape } from "@/types/layerling";
import { primitive } from "./groupIntegrity/support";

const group = () => ({
  ...primitive("g", "box", {}),
  groupedShapes: [primitive("a", "cylinder", { x: 4 }), { ...primitive("inner", "box", {}), groupedShapes: [primitive("b", "box", { hole: true })] }],
}) as WorkplaneShape;
const keyOn = (object: THREE.Object3D) => object.userData.tapeTopologyKey as string;
afterEach(() => resetCustomFontsForTests());

describe("the tape's key on a built object", () => {
  it("is the value made directly, after building, moving, turning, resizing and cloning", () => {
    const shape = group();
    const object = createShapeObject(shape, false, undefined, false);
    expect(keyOn(object)).toBe(tapeShapeTopologyKey(shape));
    const moved = { ...shape, x: 30, rotation: 45, mirrorX: true };
    updateShapeObjectTransform(object, moved);
    expect(keyOn(object)).toBe(tapeShapeTopologyKey(moved));
    const resized = { ...moved, width: 60, groupedShapes: [shape.groupedShapes![0]] };
    syncShapeObjectDimensions(object, resized);
    expect(keyOn(object)).toBe(tapeShapeTopologyKey(resized));
    expect(keyOn(object)).not.toBe(tapeShapeTopologyKey(shape));
    const copy = new THREE.Object3D();
    keyForTape(copy, resized);
    expect(keyOn(copy.clone())).toBe(tapeShapeTopologyKey(resized));
  });

  it("keeps the font revision of the draw when a font arrives before the question", () => {
    const font = { id: "custom:tape", name: "Tape", data: { glyphs: {} } } as never;
    registerCustomFont(font, true);
    const shape = { ...primitive("t", "text", {}), text: "A", font: "custom:tape" } as WorkplaneShape;
    const drawn = tapeShapeTopologyKey(shape);
    const nested = { ...group(), groupedShapes: [shape] } as WorkplaneShape;
    const nestedDrawn = tapeShapeTopologyKey(nested);
    const object = new THREE.Object3D();
    const whole = new THREE.Object3D();
    keyForTape(object, shape);
    keyForTape(whole, nested);
    const before = customFontRevisionSnapshot()("custom:tape");
    registerCustomFont(font, true);
    expect(customFontRevision("custom:tape")).not.toBe(before);
    expect([keyOn(object), keyOn(whole)]).toEqual([drawn, nestedDrawn]);
    expect(tapeShapeTopologyKey(shape)).not.toBe(drawn);
    keyForTape(object, shape);
    expect(keyOn(object)).toBe(tapeShapeTopologyKey(shape));
  });

  it("is not made until asked, and then once", () => {
    let reads = 0;
    const shape = new Proxy(group(), { get: (target, key) => { if (key === "cadBrep") reads += 1; return Reflect.get(target, key); } });
    const object = new THREE.Object3D();
    keyForTape(object, shape);
    expect(reads).toBe(0);
    void keyOn(object);
    const once = reads;
    void keyOn(object);
    expect([once > 0, reads]).toEqual([true, once]);
  });
});
