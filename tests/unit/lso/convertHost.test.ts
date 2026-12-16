/** The page's side of the extraction: what it asks of the document, what it refuses, what it says, and that it can be called off. */
import { describe, expect, it } from "vitest";
import { CONVERT_BUDGET_MS, handleExtract, type ExtractDeps, type ExtractRequest } from "@/lib/lso/convertHost";
import { conversionFingerprint } from "@/lib/lso/convert";
import type { WorkplaneNote, WorkplaneShape } from "@/types/layerling";
import { DOC_A, DOC_B, MASTER, instance, version } from "./fixtures";

const part = (id: string, patch: Partial<WorkplaneShape> = {}) => ({ id, name: id, kind: "box", color: "#d41721", x: 0, z: 0, elevation: 0, width: 10, depth: 10, height: 10, size: 10, rotation: 0, ...patch }) as WorkplaneShape;
const group = (patch: Partial<WorkplaneShape> = {}) => part("g", { kind: "group", name: "Example Group", groupedShapes: [part("a"), part("b", { x: 15 })], width: 25, groupedBaseWidth: 25, groupedBaseDepth: 10, groupedBaseHeight: 10, ...patch } as never);
const NEW = { documentId: "55555555-5555-4555-8555-555555555555", revisionId: "66666666-6666-4666-8666-666666666666" };
const request = (patch: Partial<ExtractRequest> = {}): ExtractRequest => ({ requestId: "x1", groupId: "g", uploadToken: "tok", fileIdentity: NEW, ...patch });

async function setup(options: { shapes?: WorkplaneShape[]; notes?: WorkplaneNote[]; busy?: string | null; omitted?: string; none?: boolean; hints?: Record<string, { absolutePath?: string; relativePath?: string }>; tape?: string[]; failUpload?: boolean; compile?: ExtractDeps["compile"]; replaced?: () => void } = {}) {
  const store = {};
  let replacements = 0;
  const state = { shapes: options.shapes ?? [group()], notes: options.notes ?? [] };
  const accepted = await version([{ at: [0, 0, 0], size: [25, 10, 10] }], { documentId: NEW.documentId });
  const said: [string, Record<string, any>][] = [];
  const uploaded: Uint8Array[] = [];
  let written: Record<string, any> | null = null;
  const deps: ExtractDeps = {
    snapshot: () => ({ ...state, assets: [], workspace: { units: "mm" }, snapGrid: { size: 1 }, store, replacements }),
    tapeShapeIds: () => new Set(options.tape ?? []),
    busy: () => options.busy ?? null,
    linkState: () => ({ hints: options.hints ?? {}, updateMode: "automatic", masterId: MASTER }),
    compile: options.compile ?? (async (_shapes, { onProgress }) => { onProgress(0, 1); onProgress(1, 1); return options.none ? { publication: null, omitted: options.omitted ?? "failed" } : { publication: accepted }; }),
    write: async (input) => { written = input; return new Uint8Array([1, 2, 3, 4]); },
    upload: async (bytes) => { if (options.failUpload) throw new Error("upload failed"); uploaded.push(bytes); },
    sha256: async () => "d".repeat(64),
    now: () => 1000,
  };
  return { deps, said, uploaded, written: () => written, state, replace: () => { replacements += 1; }, accepted, say: (type: string, payload: Record<string, any>) => said.push([type, payload]) };
}

const answers = (said: [string, Record<string, any>][]) => said.filter(([type]) => type === "linked.extracted").map(([, payload]) => payload);

describe("extracting a group for conversion", () => {
  it("compiles within the longer limit, reports progress, writes the file and uploads it, and says what the replacement will check", async () => {
    const t = await setup();
    let budget = 0;
    const deps = { ...t.deps, compile: async (shapes: WorkplaneShape[], options: Parameters<ExtractDeps["compile"]>[1]) => { budget = options.budgetMs; return t.deps.compile(shapes, options); } };
    const ticket = await handleExtract(request(), deps, t.say, new AbortController().signal);
    expect(budget).toBe(CONVERT_BUDGET_MS);
    expect(t.said.filter(([type]) => type === "linked.progress").map(([, payload]) => [payload.requestId, payload.done, payload.total])).toEqual([["x1", 0, 1], ["x1", 1, 1]]);
    expect(answers(t.said)).toEqual([expect.objectContaining({ requestId: "x1", status: "ok", byteLength: 4, sha256: "d".repeat(64), newDocumentId: NEW.documentId, publishedContentHash: t.accepted.publishedContentHash, name: "Example Group", notesTransferred: 0, links: [] })]);
    expect(ticket).toMatchObject({ id: "g", documentId: NEW.documentId, sha256: "d".repeat(64), publishedContentHash: t.accepted.publishedContentHash });
    expect(t.uploaded).toHaveLength(1);
    // The new document is the group with no pose, under its own identity, and nothing of the parent's other content goes with it.
    const input = t.written()!;
    expect([input.shapes.length, input.shapes[0].x, input.shapes[0].rotation, input.fileIdentity, input.notes, input.projectName, input.workspace, input.snapGrid]).toEqual([1, 0, 0, NEW, [], "Example Group", { units: "mm" }, { size: 1 }]);
    expect(Object.keys(input)).not.toContain("history");
    // Nothing else of the parent goes with it: no attached design files, no Visual Groups, no saved views.
    expect(Object.keys(input).sort()).toEqual(["assets", "createdAt", "fileIdentity", "identity", "linkHints", "linkUpdateMode", "modifiedAt", "notes", "placementElevation", "projectName", "publication", "shapes", "snapGrid", "workspace"]);
  });

  it.each([
    ["the editor is busy", { busy: "Sketch mode is active" }, { reason: "busy" }],
    ["the group is locked", { shapes: [group({ locked: true })] }, { reason: "ineligible", problem: "locked" }],
    ["the group is a hole", { shapes: [group({ hole: true })] }, { reason: "ineligible", problem: "hole" }],
    ["it is no group", { shapes: [part("g")] }, { reason: "ineligible", problem: "not-group" }],
    ["it is not there", { shapes: [part("other")] }, { reason: "gone" }],
    ["a tape is fixed inside", { tape: ["b"] }, { reason: "ineligible", problem: "tape" }],
    ["the publication cannot be made", { none: true, omitted: "failed" }, { reason: "unpublishable" }],
    ["it is too big to publish", { none: true, omitted: "too-large" }, { reason: "too-large" }],
    ["the upload fails", { failUpload: true }, { reason: "failed" }],
  ])("refuses, and changes nothing, when %s", async (_name, options, expected) => {
    const t = await setup(options as never);
    const ticket = await handleExtract(request(), t.deps, t.say, new AbortController().signal);
    expect(ticket).toBeNull();
    expect(answers(t.said)).toEqual([expect.objectContaining({ status: "refused", ...expected })]);
  });

  it("refuses a file that would carry an identity this design already has, or would be written over a file it links", async () => {
    const link = instance(await version([{ at: [0, 0, 0], size: [5, 5, 5] }], { documentId: DOC_B }), { id: "l" });
    const t = await setup({ shapes: [group(), link], hints: { [link.linked!.link]: { absolutePath: "/Users/example/Parts/Window.hly" } } });
    expect(await handleExtract(request({ fileIdentity: { ...NEW, documentId: DOC_B } }), t.deps, t.say, new AbortController().signal)).toBeNull();
    expect(await handleExtract(request({ fileIdentity: { ...NEW, documentId: MASTER } }), t.deps, t.say, new AbortController().signal)).toBeNull();
    expect(await handleExtract(request({ destination: { absolutePath: "/users/EXAMPLE/parts/window.hly/" } }), t.deps, t.say, new AbortController().signal)).toBeNull();
    expect(answers(t.said).map((answer) => answer.reason)).toEqual(["identity", "identity", "overwrites"]);
    expect(t.uploaded).toEqual([]);
  });

  it("refuses a group that links back to this design before compiling anything", async () => {
    const back = instance(await version([{ at: [0, 0, 0], size: [5, 5, 5] }], { documentId: DOC_B, dependencies: [{ documentId: MASTER, designContentHash: "a".repeat(64), publishedContentHash: "b".repeat(64) }] }), { id: "l" });
    let compiled = false;
    const t = await setup({ shapes: [group({ groupOperation: "bundle", groupedShapes: [part("a"), back] } as never)], compile: async () => { compiled = true; return { publication: null }; } });
    expect(await handleExtract(request(), t.deps, t.say, new AbortController().signal)).toBeNull();
    expect([answers(t.said), compiled, t.written(), t.uploaded]).toEqual([[expect.objectContaining({ reason: "circle" })], false, null, []]);
  });

  it("refuses an identity this design already reaches through another document", async () => {
    const deep = instance(await version([{ at: [0, 0, 0], size: [5, 5, 5] }], { documentId: DOC_B, dependencies: [{ documentId: DOC_A, designContentHash: "a".repeat(64), publishedContentHash: "b".repeat(64) }] }), { id: "l" });
    const t = await setup({ shapes: [group(), deep] });
    expect(await handleExtract(request({ fileIdentity: { ...NEW, documentId: DOC_A } }), t.deps, t.say, new AbortController().signal)).toBeNull();
    expect(answers(t.said)).toEqual([expect.objectContaining({ reason: "identity" })]);
  });

  it("rehearses the replacement before writing: what would refuse it leaves no file behind", async () => {
    let asked = 0;
    const t = await setup({ shapes: [part("s1", { x: -20 }), group({ x: 2 })].length ? [part("b", { kind: "group", groupOperation: "bundle", groupedShapes: [part("s1", { x: -20 }), group({ x: 2 })], width: 75, groupedBaseWidth: 75, groupedBaseDepth: 20, groupedBaseHeight: 12, depth: 20, height: 12 } as never)] : [] });
    // A tape on the bundle, which only the re-framing makes a problem: eligibility alone does not see it.
    const deps = { ...t.deps, tapeShapeIds: () => new Set((asked += 1) > 1 ? ["b"] : []) };
    expect(await handleExtract(request(), deps, t.say, new AbortController().signal)).toBeNull();
    expect([answers(t.said), t.written(), t.uploaded]).toEqual([[expect.objectContaining({ reason: "ineligible", problem: "tape" })], null, []]);
  });

  it("refuses when the group changed while the file was being worked out, and uploads nothing", async () => {
    const t = await setup({});
    const deps = { ...t.deps, compile: async (shapes: WorkplaneShape[], options: Parameters<ExtractDeps["compile"]>[1]) => { t.state.shapes = [group({ name: "Renamed" })]; return t.deps.compile(shapes, options); } };
    expect(await handleExtract(request(), deps, t.say, new AbortController().signal)).toBeNull();
    expect(answers(t.said)).toEqual([expect.objectContaining({ reason: "changed" })]);
    expect(t.uploaded).toEqual([]);
  });

  it("is not stopped by an edit of another object meanwhile", async () => {
    const t = await setup({ shapes: [group(), part("other")] });
    const deps = { ...t.deps, compile: async (shapes: WorkplaneShape[], options: Parameters<ExtractDeps["compile"]>[1]) => { t.state.shapes = [group(), part("other", { x: 5 })]; return t.deps.compile(shapes, options); } };
    expect(await handleExtract(request(), deps, t.say, new AbortController().signal)).not.toBeNull();
  });

  it("says nothing when called off, at any step, and uploads nothing after it", async () => {
    for (const when of ["before", "compile", "write", "upload"] as const) {
      const t = await setup();
      const stop = new AbortController();
      const hook = <T,>(step: typeof when, fn: () => Promise<T>) => async () => { if (when === step) stop.abort(); return fn(); };
      const deps: ExtractDeps = { ...t.deps, compile: async (s, o) => (hook("compile", () => t.deps.compile(s, o)))(), write: async (i) => (hook("write", () => t.deps.write(i)))(), upload: async (b, tk, sg) => (hook("upload", () => t.deps.upload(b, tk, sg)))() };
      if (when === "before") stop.abort();
      expect(await handleExtract(request(), deps, t.say, stop.signal), when).toBeNull();
      expect(answers(t.said), when).toEqual([]);
    }
  });

  it("takes from the parent only the notes pinned inside the group, and writes the hints of the links inside for the new place", async () => {
    const link = instance(await version([{ at: [0, 0, 0], size: [5, 5, 5] }], { documentId: DOC_B }), { id: "l" });
    const inside = group({ groupedShapes: [part("a"), { ...link, id: "l2" }], groupOperation: "bundle" } as never);
    const key = link.linked!.link;
    const notes = [{ id: "n1", text: "in", x: 0, y: 0, z: 0, anchor: { shapeId: "a", normalized: [0, 0, 0] } }, { id: "n2", text: "out", x: 0, y: 0, z: 0 }] as WorkplaneNote[];
    const t = await setup({ shapes: [inside], notes, hints: { [key]: { relativePath: "../Parts/Window.hly", absolutePath: "/Users/example/Parts/Window.hly" } } });
    await handleExtract(request({ linkHints: { [key]: { relativePath: "../../Parts/Window.hly", absolutePath: "/Users/example/Parts/Window.hly" } } }), t.deps, t.say, new AbortController().signal);
    expect(t.written()!.notes.map((entry: WorkplaneNote) => entry.id)).toEqual(["n1"]);
    expect(t.written()!.linkHints).toEqual({ [key]: { relativePath: "../../Parts/Window.hly", absolutePath: "/Users/example/Parts/Window.hly" } });
    expect(answers(t.said)[0]).toMatchObject({ notesTransferred: 1, links: [{ link: key, sourceDocumentId: DOC_B }] });
    expect(conversionFingerprint([inside], notes, "g")).toContain("n1".length ? "|" : "");
  });
});
