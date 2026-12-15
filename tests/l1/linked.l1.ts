// @vitest-environment jsdom
/*
 * LSO: linked objects in the running editor. A document that holds them opens, is arranged, undone, copied, saved and
 * reopened like any other; nothing models with them; and every Save carries what documents linking this one will show.
 */
import { afterEach, describe, expect, it } from "vitest";
import { strFromU8, unzipSync } from "fflate";
import { App, box } from "./harness";
import { readLinkedFile } from "@/lib/lylProject";
import { DOC_A, instance, version } from "../unit/lso/fixtures";

let app: App;
afterEach(() => app?.close());

const window10 = () => version([{ at: [0, 0, 0], size: [10, 20, 4] }, { at: [20, 0, 0], size: [5, 5, 5], color: "#0098c7" }]);
async function open(patch: Parameters<typeof instance>[1] = {}) {
  app = await App.open([instance(await window10(), { id: "W", name: "Window", origin: [5, 0, 5], ...patch }), box("B", { x: 60 })]);
}
const nodes = (saved: { document: any }) => saved.document.states[0].nodes as { objectType: string; definition: Record<string, any> }[];
const linkedNodes = (saved: { document: any }) => nodes(saved).filter((node) => node.objectType === "linked-instance");
const versions = (saved: { document: any }) => Object.keys(saved.document.linkedVersions ?? {});

async function chooseBoth() {
  app.send("ribbon.native", { enabled: true });
  await app.settle(400);
  app.select("W", "B");
  await app.settle(400);
}

describe("a linked object in the editor", () => {
  it("opens and saves unchanged, and the object tree names it", async () => {
    await open({ rotation: 30, scale: 2 });
    const saved = await app.save();
    const [node] = linkedNodes(saved);
    expect([node.definition.id, node.definition.kind, node.definition.linkScale, node.definition.rotation]).toEqual(["W", "linked", 2, 30]);
    expect(versions(saved)).toHaveLength(1);
    expect(saved.document.requiredFeatures).toEqual(["linked-objects-1"]);
  });

  it("is duplicated, deleted and brought back by Undo, sharing one stored version", async () => {
    await open();
    app.select("W");
    await app.settle(300);
    app.command("edit.duplicate");
    await app.settle(600);
    let saved = await app.save();
    expect(linkedNodes(saved)).toHaveLength(2);
    expect(versions(saved)).toHaveLength(1);
    expect(saved.document.assets.filter((asset: { kind: string }) => asset.kind.startsWith("compiled"))).toHaveLength(2);
    app.select(...linkedNodes(saved).map((node) => String(node.definition.id)));
    await app.settle(300);
    app.command("edit.delete");
    await app.settle(600);
    saved = await app.save();
    expect(linkedNodes(saved)).toHaveLength(0);
    // Nothing written still uses the version, so it is not written; Undo has it, and it is written again.
    expect(saved.document.linkedVersions).toBeUndefined();
    await app.undo();
    saved = await app.save();
    expect([linkedNodes(saved).length, versions(saved).length]).toEqual([2, 1]);
  });

  it("keeps its size in proportion when a height is typed", async () => {
    await open();
    app.select("W");
    app.inspectorShown();
    await app.settle(300);
    const typed = await app.commitField("W", "height", "60");
    await app.settle(600);
    await app.ack(typed);
    const [node] = linkedNodes(await app.save());
    expect([node.definition.linkScale, node.definition.width, node.definition.height, node.definition.depth]).toEqual([3, 75, 60, 15]);
  });

  it("holds still under its own lock", async () => {
    await open({ locked: true });
    app.select("W");
    await app.settle(300);
    app.command("edit.delete");
    await app.settle(600);
    expect(linkedNodes(await app.save())).toHaveLength(1);
  });

  it("is bundled with its link, moved with the bundle, and taken apart again", async () => {
    await open();
    await chooseBoth();
    app.send("ribbon.invoke", { toolId: "bundle" });
    await app.settle(900);
    let saved = await app.save();
    expect(nodes(saved).filter((node) => node.objectType === "group").map((node) => node.definition.groupOperation)).toEqual(["bundle"]);
    expect([linkedNodes(saved).length, versions(saved).length]).toEqual([1, 1]);
    app.send("ribbon.invoke", { toolId: "ungroup" });
    await app.settle(900);
    saved = await app.save();
    expect(nodes(saved).filter((node) => node.objectType === "group")).toHaveLength(0);
    expect([linkedNodes(saved).length, linkedNodes(saved)[0].definition.linkScale, versions(saved).length]).toEqual([1, 1, 1]);
  });

  it("control: two ordinary boxes group with this command", async () => {
    app = await App.open([box("W", { x: -60 }), box("B", { x: 60 })]);
    await chooseBoth();
    app.send("ribbon.invoke", { toolId: "group" });
    await app.settle(2500);
    expect(nodes(await app.save()).filter((node) => node.objectType === "group")).toHaveLength(1);
  });

  it("is not taken into a group that would model with it", async () => {
    await open();
    await chooseBoth();
    app.send("ribbon.invoke", { toolId: "group" });
    await app.settle(2500);
    const saved = await app.save();
    expect(nodes(saved).filter((node) => node.objectType === "group")).toHaveLength(0);
    expect(linkedNodes(saved)).toHaveLength(1);
  });

  it("is copied and pasted with its link", async () => {
    await open();
    app.select("W");
    await app.settle(300);
    app.command("edit.copy");
    await app.settle(300);
    app.command("edit.paste");
    await app.settle(900);
    const saved = await app.save();
    expect(linkedNodes(saved)).toHaveLength(2);
    expect(versions(saved)).toHaveLength(1);
  });

  it("is carried in the publication of a Save, and not of a recovery snapshot", async () => {
    await open();
    const recovery = await app.save("recovery");
    expect(Object.keys(unzipSync(recovery.bytes)).filter((path) => path.startsWith("published/"))).toEqual([]);
    const identity = { documentId: crypto.randomUUID() as string, revisionId: crypto.randomUUID() as string };
    const saved = await app.save("save", identity);
    const content = await readLinkedFile(saved.bytes);
    if (content.status !== "ok") throw new Error("unavailable");
    expect([content.version.documentId, content.version.revisionId]).toEqual([identity.documentId, identity.revisionId]);
    // The linked object's two bodies, each on its own, and the box.
    expect(content.version.bodies.map((body) => body.geometry)).toEqual(["ok", "ok", "ok"]);
    expect(content.version.dependencies.map((entry) => entry.documentId)).toEqual([DOC_A]);
    expect(JSON.parse(strFromU8(unzipSync(saved.bytes)["published/manifest.json"])).schema).toBe("hundchen.published/1");
  });

  it("reopens from its own save with everything in place", async () => {
    await open({ scale: 1.5, mirrorX: true, multicolor: false, color: "#123456" });
    const saved = await app.save("save");
    app.close();
    app = await App.openBytes(saved.bytes);
    const again = await app.save();
    expect(linkedNodes(again)[0].definition).toEqual(linkedNodes(saved)[0].definition);
    expect(again.document.linkedVersions).toEqual(saved.document.linkedVersions);
  });
});

describe("two copies of one linked document side by side", () => {
  it("are duplicated, deleted, undone and saved each with its own link", async () => {
    const first = await window10();
    const second = await version([{ at: [0, 0, 0], size: [30, 20, 4] }], { revision: 2 });
    app = await App.open([instance(first, { id: "A", link: "first" }), instance(second, { id: "B2", link: "second", origin: [80, 0, 0] })]);
    const links = async () => linkedNodes(await app.save()).map((node) => node.definition.linkKey).sort();
    app.select("A");
    await app.settle(300);
    app.command("edit.duplicate");
    await app.settle(600);
    expect(await links()).toEqual(["first", "first", "second"]);
    app.select("B2");
    await app.settle(300);
    app.command("edit.delete");
    await app.settle(600);
    expect(Object.keys((await app.save()).document.links)).toEqual(["first"]);
    await app.undo();
    expect(Object.keys((await app.save()).document.links)).toEqual(["first", "second"]);
    expect(versions(await app.save())).toHaveLength(2);
  });
});

describe("where linked documents are, and how they update (P48)", () => {
  const dirty = () => ([...app.posts].reverse().find((post) => post.type === "document.changed")?.payload as { dirty: boolean } | undefined)?.dirty ?? false;
  const location = async (path: string, byPerson: boolean) => {
    app.send("linked.apply", { requestId: "at", operation: { kind: byPerson ? "locate" : "repairHint", link: `link-to-${DOC_A}`, hint: { absolutePath: path } } });
    await app.settle(300);
  };
  const links = async () => (await app.save()).document.links;

  it("a location the host repairs is written with the next save and leaves the document unmodified", async () => {
    await open();
    await location("/moved/Window.hly", false);
    expect(dirty()).toBe(false);
    expect(await links()).toEqual({ [`link-to-${DOC_A}`]: { absolutePath: "/moved/Window.hly", documentId: DOC_A } });
  });

  it("Locate modifies the document and is not an Undo step", async () => {
    await open();
    await location("/chosen/Window.hly", true);
    expect(dirty()).toBe(true);
    await app.undo();
    expect((await links())[`link-to-${DOC_A}`].absolutePath).toBe("/chosen/Window.hly");
    expect(linkedNodes(await app.save())).toHaveLength(1);
  });

  it("the update mode modifies the document, is saved, and is not an Undo step", async () => {
    await open();
    app.send("linked.setUpdateMode", { requestId: "m1", mode: "manual" });
    await app.settle(300);
    expect(dirty()).toBe(true);
    await app.undo();
    expect((await app.save()).document.linkUpdateMode).toBe("manual");
    app.send("linked.setUpdateMode", { requestId: "m2", mode: "automatic" });
    await app.settle(300);
    expect(dirty()).toBe(false);
  });
});
