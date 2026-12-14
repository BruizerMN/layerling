/** Insert and Relink: what stays, what refuses, and the version the document already uses. */
import { describe, expect, it } from "vitest";
import { insertLinked, reconcilePasted, relinkInstances, relinkLink } from "@/lib/lso/commands";
import { reviewEdit } from "@/lib/document/commandRules";
import { sourceOrigin } from "@/lib/lso/placement";
import { canonicalizeShape } from "@/lib/workplaneShapes";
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

  it("joins a link the host names, asking when its version differs", async () => {
    const held = instance(await a1());
    const link = held.linked!.link;
    const same = insertLinked([held], { version: await a1(), link, name: "W", origin, masterId: MASTER });
    expect("shapes" in same && [same.shapes[1].linked!.link, same.shapes[1].linked!.version]).toEqual([link, held.linked!.version]);
    const newer = await a2();
    expect(insertLinked([held], { version: newer, link, name: "W", origin, masterId: MASTER })).toMatchObject({ refused: { reason: "version-conflict", instances: [{ id: held.id }] } });
    const keep = insertLinked([held], { version: newer, link, name: "W", origin, masterId: MASTER, onConflict: "keep-current" });
    expect("shapes" in keep && keep.shapes.map((shape) => shape.linked!.version)).toEqual([held.linked!.version, held.linked!.version]);
    const all = insertLinked([held], { version: newer, link, name: "W", origin, masterId: MASTER, onConflict: "use-new-for-all" });
    expect("shapes" in all && all.shapes.map((shape) => shape.linked!.version)).toEqual([newer, newer]);
  });

  it("gives another file of the same identity a link of its own, beside the first", async () => {
    const held = instance(await a1());
    const result = insertLinked([held], { version: await a2(), name: "W", origin, masterId: MASTER });
    if ("refused" in result) throw new Error("refused");
    expect(result.shapes[0]).toBe(held);
    expect(result.shapes[1].linked!.link).not.toBe(held.linked!.link);
    expect(result.shapes.map((shape) => shape.linked!.version.documentId)).toEqual([DOC_A, DOC_A]);
  });

  it("needs one confirmation before the newer version reaches protected instances of the link", async () => {
    const held = instance(await a1(), { locked: true });
    const input = { version: await a2(), link: held.linked!.link, name: "W", origin, masterId: MASTER, onConflict: "use-new-for-all" as const };
    const ask = insertLinked([held], input);
    if (!("refused" in ask) || ask.refused.reason !== "confirm") throw new Error("expected a question");
    const agreed = insertLinked([held], { ...input, confirmed: ask.refused.protected });
    expect("shapes" in agreed && [agreed.shapes[0].linked!.version, agreed.shapes[0].locked]).toEqual([input.version, true]);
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

  it.each([["its own lock", false], ["a lock on the bundle around it", true]])("asks first under %s, then relinks with every lock intact", async (_name, outer) => {
    const link = instance(await a1(), { id: "one", shapeLocked: !outer });
    const shapes = outer ? [{ id: "wall", name: "Wall", kind: "box", color: "#000000", x: 0, z: 0, width: 10, depth: 10, height: 10, size: 10, rotation: 0, groupOperation: "bundle", groupedShapes: [link], locked: true } as WorkplaneShape] : [link];
    const input = { ids: ["one"], version: await b(), masterId: MASTER };
    const ask = relinkInstances(shapes, input);
    if (!("refused" in ask) || ask.refused.reason !== "confirm") throw new Error("expected a question");
    expect(ask.refused.protected.map((entry) => [entry.id, entry.holders.map((holder) => holder.id)])).toEqual([["one", [outer ? "wall" : "one"]]]);
    const done = relinkInstances(shapes, { ...input, confirmed: ask.refused.protected });
    if ("refused" in done) throw new Error("refused");
    expect([done.shapes[0].locked, done.shapes[0].shapeLocked]).toEqual([shapes[0].locked, shapes[0].shapeLocked]);
    const review = (linkedChange?: typeof done.change) => reviewEdit(shapes, done.shapes, { members: null, canonicalize: canonicalizeShape, linkedChange }).outcome;
    expect(review()).toBe("refused");
    expect(review(done.change)).toBe("apply");
    // The declaration covers that change and nothing added to it.
    expect(reviewEdit(shapes, done.shapes.map((shape) => ({ ...shape, color: "#ffffff" })), { members: null, canonicalize: canonicalizeShape, linkedChange: done.change }).outcome).toBe("refused");
  });

  it("is seen as a change even when the box and the content stay the same", async () => {
    const one = instance(await a1(), { id: "one" });
    const result = relinkInstances([one], { ids: ["one"], version: await version([{ at: [0, 0, 0], size: [10, 10, 10] }], { documentId: DOC_B }), masterId: MASTER });
    if ("refused" in result) throw new Error("refused");
    expect(reviewEdit([one], result.shapes, { members: null, canonicalize: canonicalizeShape }).outcome).toBe("apply");
  });

  it("makes a new link for another file, so that going back restores the old relationship", async () => {
    const chosen = instance(await a1(), { id: "one" });
    const result = relinkInstances([chosen], { ids: ["one"], version: await b(), masterId: MASTER });
    if ("refused" in result) throw new Error("refused");
    expect(result.shapes[0].linked!.link).not.toBe(chosen.linked!.link);
  });

  it("moves only the chosen instance to a copy of the same identity, and only its locks count", async () => {
    const one = instance(await a1(), { id: "one" });
    const two = instance(one.linked!.version, { id: "two", locked: true });
    const copy = await version([{ at: [0, 0, 0], size: [99, 10, 10] }], { revision: 9, ancestors: [] });
    const result = relinkInstances([one, two], { ids: ["one"], version: copy, masterId: MASTER });
    if ("refused" in result) throw new Error("refused");
    expect(result.shapes[1]).toBe(two);
    expect(result.change.moves).toEqual([{ ids: ["one"], link: result.shapes[0].linked!.link, version: copy }]);
    expect([result.shapes[0].linked!.version, result.shapes[0].linked!.link === one.linked!.link]).toEqual([copy, false]);
  });

  it("moves a whole relationship to one new link, leaving a second link to a copy alone", async () => {
    const first = instance(await a1(), { id: "one", link: "first" });
    const second = instance(first.linked!.version, { id: "two", link: "first", hidden: true });
    const other = instance(await a2(), { id: "three", link: "second" });
    const result = relinkLink([first, second, other], { from: "first", version: await b(), masterId: MASTER });
    if ("refused" in result) throw new Error("refused");
    const links = result.shapes.map((shape) => shape.linked!.link);
    expect(links[0]).toBe(links[1]);
    expect(links[0]).not.toBe("first");
    expect(result.shapes[2]).toBe(other);
    expect(relinkLink([first, { ...second, shapeLocked: true }], { from: "first", version: await b(), masterId: MASTER })).toMatchObject({ refused: { reason: "confirm", protected: [{ id: "two" }] } });
    expect(relinkLink([first], { from: "nothing", version: await b(), masterId: MASTER })).toEqual({ refused: { reason: "gone" } });
  });

  it("is refused when an instance is gone", async () => {
    expect(relinkInstances([], { ids: ["one"], version: await b(), masterId: MASTER })).toEqual({ refused: { reason: "gone" } });
  });
});

describe("pasting linked objects", () => {
  it("joins the destination's link when it is the same file, keeping the destination's version", async () => {
    const here = instance(await a1(), { id: "here", link: "mine" });
    const pasted = instance(await a2(), { id: "p", link: "theirs", scale: 2 });
    const result = reconcilePasted([here], [pasted], MASTER, () => true);
    expect([result.keptVersion, result.refused]).toEqual([1, 0]);
    expect([result.shapes[0].linked!.link, result.shapes[0].linked!.version, result.shapes[0].linked!.scale]).toEqual(["mine", here.linked!.version, 2]);
  });

  it("keeps the pasted relationship beside the destination's when the files are not known to be one", async () => {
    const here = instance(await a1(), { id: "here", link: "mine" });
    const pasted = instance(await a2(), { id: "p", link: "theirs" });
    const result = reconcilePasted([here], [pasted], MASTER);
    expect(result.shapes).toEqual([pasted]);
    expect(result.keptVersion).toBe(0);
  });

  it("leaves out what would make this document link itself", async () => {
    const own = instance(await version([{ at: [0, 0, 0], size: [1, 1, 1] }], { documentId: MASTER }));
    const through = instance(await version([{ at: [0, 0, 0], size: [1, 1, 1] }], { documentId: DOC_B, dependencies: [{ documentId: MASTER, designContentHash: "a".repeat(64), publishedContentHash: "b".repeat(64) }] }));
    const fine = instance(await a1());
    const result = reconcilePasted([], [own, through, fine], MASTER);
    expect([result.shapes, result.refused]).toEqual([[fine], 2]);
  });
});
