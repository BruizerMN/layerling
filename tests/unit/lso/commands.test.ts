/** Insert and Relink: what stays, what refuses, and the version the document already uses. */
import { describe, expect, it } from "vitest";
import { insertLinked, reconcilePasted, relinkInstances } from "@/lib/lso/commands";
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
    expect("shapes" in same && same.shapes[1].linked!.link).toBe(held.linked!.link);
    expect("shapes" in same && same.shapes[1].linked!.version).toBe(held.linked!.version);
    const newer = await a2();
    expect(insertLinked([held], { version: newer, name: "W", origin, masterId: MASTER })).toMatchObject({ refused: { reason: "other-file", instances: [{ id: held.id }] } });
    expect(insertLinked([held], { version: newer, link: held.linked!.link, name: "W", origin, masterId: MASTER })).toMatchObject({ refused: { reason: "version-conflict" } });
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

  it("makes a new link for another file, so that going back restores the old relationship", async () => {
    const chosen = instance(await a1(), { id: "one" });
    const result = relinkInstances([chosen], { ids: ["one"], version: await b(), masterId: MASTER });
    if ("refused" in result) throw new Error("refused");
    expect(result.shapes[0].linked!.link).not.toBe(chosen.linked!.link);
  });

  it("between two files of one identity: one link per document, all move or none, and locks count for those that move along", async () => {
    const one = instance(await a1(), { id: "one" });
    const two = instance(one.linked!.version, { id: "two" });
    const copy = await version([{ at: [0, 0, 0], size: [99, 10, 10] }], { revision: 9, ancestors: [] });
    const ask = relinkInstances([one, two], { ids: ["one"], version: copy, masterId: MASTER });
    expect(ask).toMatchObject({ refused: { reason: "other-file", instances: [{ id: "two" }] } });
    const all = relinkInstances([one, two], { ids: ["one"], version: copy, masterId: MASTER, onConflict: "use-new-for-all" });
    if ("refused" in all) throw new Error("refused");
    const links = all.shapes.map((shape) => shape.linked!.link);
    expect(new Set(links).size).toBe(1);
    expect(links[0]).not.toBe(one.linked!.link);
    expect(all.shapes.map((shape) => shape.linked!.version)).toEqual([copy, copy]);
    const keep = relinkInstances([one, two], { ids: ["one"], version: copy, masterId: MASTER, onConflict: "keep-current" });
    expect("shapes" in keep && keep.shapes).toEqual([one, two]);
    expect(relinkInstances([one, { ...two, locked: true }], { ids: ["one"], version: copy, masterId: MASTER, onConflict: "use-new-for-all" })).toMatchObject({ refused: { reason: "locked", id: "two" } });
    // The whole set chosen: the same identity in another file is simply a new link.
    const both = relinkInstances([one, two], { ids: ["one", "two"], version: copy, masterId: MASTER });
    expect("shapes" in both && both.shapes[0].linked!.link).not.toBe(one.linked!.link);
  });

  it("is refused when an instance is gone", async () => {
    expect(relinkInstances([], { ids: ["one"], version: await b(), masterId: MASTER })).toEqual({ refused: { reason: "gone" } });
  });
});

describe("pasting linked objects", () => {
  it("joins the destination's link for the same document and keeps the destination's version", async () => {
    const here = instance(await a1(), { id: "here", link: "mine" });
    const newer = await a2();
    const pasted = instance(newer, { id: "p", link: "theirs", scale: 2 });
    const result = reconcilePasted([here], [pasted], MASTER);
    expect([result.keptVersion, result.refused]).toEqual([1, 0]);
    expect([result.shapes[0].linked!.link, result.shapes[0].linked!.version, result.shapes[0].linked!.scale]).toEqual(["mine", here.linked!.version, 2]);
  });

  it("leaves out what would make this document link itself", async () => {
    const own = instance(await version([{ at: [0, 0, 0], size: [1, 1, 1] }], { documentId: MASTER }));
    const through = instance(await version([{ at: [0, 0, 0], size: [1, 1, 1] }], { documentId: DOC_B, dependencies: [{ documentId: MASTER, designContentHash: "a".repeat(64), publishedContentHash: "b".repeat(64) }] }));
    const fine = instance(await a1());
    const result = reconcilePasted([], [own, through, fine], MASTER);
    expect([result.shapes, result.refused]).toEqual([[fine], 2]);
  });
});
