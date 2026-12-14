/** Insert and Relink: what stays, what refuses, and the version the document already uses. */
import { describe, expect, it } from "vitest";
import { insertLinked, relinkInstances } from "@/lib/lso/commands";
import { sourceOrigin } from "@/lib/lso/placement";
import { linkedEditRefused } from "@/lib/lso/rules";
import type { WorkplaneShape } from "@/types/layerling";
import { DOC_A, DOC_B, instance, MASTER, version } from "./fixtures";

const a1 = () => version([{ at: [0, 0, 0], size: [10, 10, 10] }]);
const a2 = () => version([{ at: [0, 0, 0], size: [12, 10, 10] }], { revision: 2 });
const b = () => version([{ at: [-4, 0, -4], size: [8, 30, 8] }], { documentId: DOC_B });
const origin = { x: 5, y: 2, z: -7 };

describe("inserting", () => {
  it("stands the linked document's origin where asked", async () => {
    const result = insertLinked([], { version: await b(), name: "Window", origin, masterId: MASTER });
    if ("refused" in result) throw new Error("refused");
    const [added] = result.shapes;
    expect(sourceOrigin(added, added.linked!).toArray()).toEqual([5, 2, -7]);
    expect(linkedEditRefused([], result.shapes)).toBeNull();
  });

  it("shares the version already used when the content is the same, and asks when it differs", async () => {
    const held = instance(await a1());
    const same = insertLinked([held], { version: await a1(), name: "W", origin, masterId: MASTER });
    expect("shapes" in same && same.shapes[1].linked!.version).toBe(held.linked!.version);
    const newer = await a2();
    expect(insertLinked([held], { version: newer, name: "W", origin, masterId: MASTER })).toMatchObject({ refused: { reason: "version-conflict", instances: [{ id: held.id }] } });
    const keep = insertLinked([held], { version: newer, name: "W", origin, masterId: MASTER, onConflict: "keep-current" });
    expect("shapes" in keep && keep.shapes.map((shape) => shape.linked!.version.publishedContentHash)).toEqual([held.linked!.version.publishedContentHash, held.linked!.version.publishedContentHash]);
    const all = insertLinked([held], { version: newer, name: "W", origin, masterId: MASTER, onConflict: "use-new-for-all" });
    expect("shapes" in all && all.shapes.map((shape) => shape.linked!.version)).toEqual([newer, newer]);
  });

  it("refuses itself", async () => {
    expect(insertLinked([], { version: await a1(), name: "W", origin, masterId: DOC_A })).toEqual({ refused: { reason: "self" } });
  });
});

describe("relinking", () => {
  it("changes only the chosen instances and keeps everything this document owns", async () => {
    const chosen = instance(await a1(), { id: "one", rotation: 45, mirrorZ: true, scale: 1.5, name: "North", color: "#123456", multicolor: false, origin: [3, 4, 5] });
    const other = instance(chosen.linked!.version, { id: "two" });
    const result = relinkInstances([chosen, other], { ids: ["one"], version: await b(), masterId: MASTER });
    if ("refused" in result) throw new Error("refused");
    const [after, untouched] = result.shapes;
    expect(untouched).toBe(other);
    expect(after.linked!.version.documentId).toBe(DOC_B);
    for (const key of ["id", "name", "color", "multicolor", "rotation", "mirrorZ"] as const) expect(after[key], key).toEqual(chosen[key]);
    expect(after.linked!.scale).toBe(1.5);
    expect(sourceOrigin(after, after.linked!).distanceTo(sourceOrigin(chosen, chosen.linked!))).toBeLessThan(1e-6);
  });

  it.each([["its own lock", false], ["a lock on the bundle around it", true]])("is refused by %s", async (_name, outer) => {
    const link = instance(await a1(), { id: "one", shapeLocked: !outer });
    const shapes = outer ? [{ id: "wall", name: "Wall", kind: "box", color: "#000000", x: 0, z: 0, width: 10, depth: 10, height: 10, size: 10, rotation: 0, groupOperation: "bundle", groupedShapes: [link], locked: true } as WorkplaneShape] : [link];
    expect(relinkInstances(shapes, { ids: ["one"], version: await b(), masterId: MASTER })).toMatchObject({ refused: { reason: "locked", id: outer ? "wall" : "one" } });
  });

  it("is refused when an instance is gone", async () => {
    expect(relinkInstances([], { ids: ["one"], version: await b(), masterId: MASTER })).toEqual({ refused: { reason: "gone" } });
  });
});
