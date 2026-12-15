/** When a newer version of a linked document may come in: locks (approved Option A), automatic mode, and results that arrive late. */
import { MAX_OPENED_LINKS, OpenedLinks } from "@/lib/lso/hostSession";
import { describe, expect, it } from "vitest";
import { circleRefusal, dependenciesOf } from "@/lib/lso/dependencies";
import { protectedInstances } from "@/lib/lso/protection";
import { withLinkedVersion } from "@/lib/lso/replace";
import { automaticMayAccept, judgeUpdate, linkState, takeUpdateTicket, UpdateMemory } from "@/lib/lso/updates";
import type { WorkplaneShape } from "@/types/layerling";
import { DOC_A, DOC_B, instance, MASTER, version } from "./fixtures";

const L = `link-to-${DOC_A}`;

const v1 = () => version([{ at: [0, 0, 0], size: [10, 10, 10] }]);
const v2 = () => version([{ at: [0, 0, 0], size: [12, 10, 10] }], { revision: 2 });
const bundle = (parts: WorkplaneShape[], patch: Partial<WorkplaneShape> = {}) => ({ id: "bundle", name: "Wall", kind: "box", color: "#000000", x: 0, z: 0, width: 10, depth: 10, height: 10, size: 10, rotation: 0, groupOperation: "bundle", groupedShapes: parts, ...patch }) as WorkplaneShape;
const store = {};
const at = { document: { store, replacements: 1 }, context: 0 };

describe("protected instances", () => {
  it.each([["Lock Object", { locked: true }], ["Lock Properties", { shapeLocked: true }]])("include one with %s, and ones inside a locked bundle at any depth, hidden included", async (_name, lock) => {
    const accepted = await v1();
    const own = instance(accepted, { id: "own", ...lock });
    const deep = instance(accepted, { id: "deep", hidden: true });
    const free = instance(accepted, { id: "free" });
    const shapes = [own, free, bundle([bundle([deep], { id: "inner", ...lock })], { id: "outer" })];
    expect(protectedInstances(shapes, L)).toEqual([
      { id: "own", name: "Window", holders: [{ id: "own", name: "Window" }] },
      { id: "deep", name: "Window", holders: [{ id: "inner", name: "Wall" }] },
    ]);
    expect(protectedInstances(shapes, "another-link")).toEqual([]);
  });

  it("keep every lock and every property of their own through a confirmed update", async () => {
    const shape = instance(await v1(), { locked: true, shapeLocked: true, name: "North", color: "#123456", multicolor: false, scale: 2, rotation: 30 });
    const [after] = withLinkedVersion([shape], L, await v2());
    for (const key of ["id", "name", "locked", "shapeLocked", "color", "multicolor", "rotation", "hidden"] as const) expect(after[key], key).toEqual(shape[key]);
    expect(after.linked!.scale).toBe(2);
    expect(after.width).toBe(24);
  });
});

describe("automatic mode", () => {
  const may = async (shapes: WorkplaneShape[], memory = new UpdateMemory(), mode: "automatic" | "manual" = "automatic") => automaticMayAccept(shapes, L, await v2(), { established: true, mode, memory, masterId: MASTER });

  it("accepts a changed, complete version of a free instance", async () => {
    expect(await may([instance(await v1())])).toBe(true);
  });

  it("never accepts when anything protected is affected, in manual mode, after Not Now, or a second time", async () => {
    const free = instance(await v1());
    expect(await may([free, bundle([instance(await v1())], { locked: true })])).toBe(false);
    expect(await may([free], new UpdateMemory(), "manual")).toBe(false);
    const declined = new UpdateMemory();
    declined.decline(L, await v2());
    expect(await may([free], declined)).toBe(false);
    // Accepted once, then undone: the instances show the older version again and it is left that way.
    const applied = new UpdateMemory();
    applied.noteAutomatic(L, await v2());
    expect(await may([free], applied)).toBe(false);
  });

  it("remembers Not Now for one link, not for a second link to a copy of the same document", async () => {
    const memory = new UpdateMemory();
    memory.decline("another-link", await v2());
    expect(await may([instance(await v1())], memory)).toBe(true);
  });

  it("never takes a version with less information than the one shown, or one that would go in a circle", async () => {
    const free = instance(await v1());
    const incomplete = await version([{ at: [0, 0, 0], size: [12, 10, 10], appearance: "unavailable" }], { revision: 2 });
    const circular = await version([{ at: [0, 0, 0], size: [12, 10, 10] }], { revision: 2, dependencies: [{ documentId: MASTER, designContentHash: "a".repeat(64), publishedContentHash: "b".repeat(64) }] });
    expect(linkState(free.linked!.version, incomplete)).toBe("incomplete");
    expect(automaticMayAccept([free], L, incomplete, { established: true, mode: "automatic", memory: new UpdateMemory(), masterId: MASTER })).toBe(false);
    expect(automaticMayAccept([free], L, circular, { established: true, mode: "automatic", memory: new UpdateMemory(), masterId: MASTER })).toBe(false);
  });

  it("takes nothing unasked from a file that is not the one the link tracks, even a later save", async () => {
    const free = instance(await v1());
    expect(automaticMayAccept([free], L, await v2(), { established: false, mode: "automatic", memory: new UpdateMemory(), masterId: MASTER })).toBe(false);
  });

  it("never takes a version that is not a later save of the one shown, such as a diverged copy", async () => {
    const free = instance(await v1());
    const copy = await version([{ at: [0, 0, 0], size: [13, 10, 10] }], { revision: 7, ancestors: [] });
    expect(automaticMayAccept([free], L, copy, { established: true, mode: "automatic", memory: new UpdateMemory(), masterId: MASTER })).toBe(false);
  });

  it("does not treat a change that alters nothing visible as an update", async () => {
    const accepted = await v1();
    const same = await version([{ at: [0, 0, 0], size: [10, 10, 10] }], { revision: 2, design: "1234" });
    expect(linkState(accepted, same)).toBe("design-only");
    expect(automaticMayAccept([instance(accepted)], L, same, { established: true, mode: "automatic", memory: new UpdateMemory(), masterId: MASTER })).toBe(false);
  });
});

describe("a result that arrives after a wait", () => {
  async function asked(shapes: WorkplaneShape[], agreed: Parameters<typeof takeUpdateTicket>[3] = {}) {
    const candidate = await v2();
    const ticket = takeUpdateTicket(shapes, L, candidate, at, agreed);
    const now = { shapes, ...at, sourceRevisionId: candidate.revisionId, masterId: MASTER };
    return { ticket, now, candidate };
  }

  it("is applied to every instance there is then, including one made during the wait", async () => {
    const first = instance(await v1());
    const { ticket, now, candidate } = await asked([first]);
    const later = [first, instance(first.linked!.version)];
    expect(judgeUpdate(ticket, { ...now, shapes: later })).toBeNull();
    expect(withLinkedVersion(later, L, candidate).map((shape) => shape.linked!.version)).toEqual([candidate, candidate]);
  });

  it.each([
    ["another document is in the window", { document: { store, replacements: 2 } }, "document"],
    ["a group was entered or left", { context: 1 }, "context"],
    ["the linked file can no longer be read", { sourceRevisionId: null }, "source-unreadable"],
    ["the linked file has been saved again", { sourceRevisionId: "00000000-0000-4000-8000-000000000009" }, "source-moved"],
    ["the instances are gone", { shapes: [] }, "link-gone"],
  ])("is refused when %s", async (_name, change, reason) => {
    const { ticket, now } = await asked([instance(await v1())]);
    expect(judgeUpdate(ticket, { ...now, ...change })).toMatchObject({ reason });
  });

  it("is refused when another version got there first", async () => {
    const { ticket, now } = await asked([instance(await v1())]);
    const other = await version([{ at: [0, 0, 0], size: [99, 10, 10] }], { revision: 3 });
    expect(judgeUpdate(ticket, { ...now, shapes: withLinkedVersion(now.shapes, L, other) })).toEqual({ reason: "already-changed" });
  });

  it("asks again when something became protected that the person was not told about, and not when a lock came off", async () => {
    const free = instance(await v1(), { id: "a" });
    const held = instance(free.linked!.version, { id: "b", locked: true });
    const shapes = [free, held];
    const { ticket, now } = await asked(shapes, { confirmed: protectedInstances(shapes, L) });
    expect(judgeUpdate(ticket, now)).toBeNull();
    expect(judgeUpdate(ticket, { ...now, shapes: [free, { ...held, locked: false }] })).toBeNull();
    expect(judgeUpdate(ticket, { ...now, shapes: [{ ...free, locked: true }, held] })).toMatchObject({ reason: "confirm" });
    expect(judgeUpdate(ticket, { ...now, shapes: [free, bundle([held], { locked: true })] })).toMatchObject({ reason: "confirm" });
  });

  it("is never applied over a protected instance without a confirmation", async () => {
    const { ticket, now } = await asked([instance(await v1(), { locked: true })]);
    expect(judgeUpdate(ticket, now)).toMatchObject({ reason: "confirm" });
  });
});

describe("circles", () => {
  it("are refused from the published lists alone, directly and through others", async () => {
    expect(circleRefusal(DOC_A, await v1())).toBe("self");
    const inner = instance(await version([{ at: [0, 0, 0], size: [1, 1, 1] }], { documentId: MASTER }), { hidden: true });
    const middle = await version([{ at: [0, 0, 0], size: [1, 1, 1] }], { documentId: DOC_B, dependencies: dependenciesOf([bundle([inner])]) });
    expect(circleRefusal(MASTER, middle)).toBe("circle");
    const outer = dependenciesOf([instance(middle)]);
    expect(outer.map((entry) => entry.documentId).sort()).toEqual([DOC_B, MASTER].sort());
  });
});

describe("opened linked files", () => {
  const store = {};
  const at = { store, replacements: 1 };

  it("are stale once the document has been replaced, all of them, also one still being read", async () => {
    const opened = new OpenedLinks();
    const accepted = await version([{ at: [0, 0, 0], size: [1, 1, 1] }]);
    opened.put("a", accepted, at);
    expect(opened.get("a", at)).toBe(accepted);
    expect(opened.get("a", { store, replacements: 2 })).toBeNull();
    // Not revived by looking again from the old document's point of view.
    expect(opened.get("a", at)).toBeNull();
    opened.put("b", accepted, at, { store, replacements: 2 });
    expect(opened.get("b", { store, replacements: 2 })).toBeNull();
    opened.put("c", accepted, at);
    expect(opened.get("c", { store: {}, replacements: 1 })).toBeNull();
  });

  it("are limited in number and let go when released", async () => {
    const opened = new OpenedLinks();
    const accepted = await version([{ at: [0, 0, 0], size: [1, 1, 1] }]);
    for (let index = 0; index <= MAX_OPENED_LINKS; index += 1) opened.put(`r${index}`, accepted, at);
    expect([opened.get("r0", at), opened.get("r1", at)]).toEqual([null, accepted]);
    opened.release("r1");
    expect(opened.get("r1", at)).toBeNull();
  });
});
