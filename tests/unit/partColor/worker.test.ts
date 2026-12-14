/**
 * The worker's route against the synchronous computation, bit for bit: the input copied out as for a job, sent across a
 * real transfer boundary (the sender's arrays are emptied), computed by the worker's own message handler in slices,
 * sent back the same way, and made into a body. Nothing the document or the renderer holds may be emptied on the way.
 * PART_COLOR_CORPUS adds every Multicolor group of real designs.
 */
import { readFileSync } from "node:fs";
import { beforeAll, describe, expect, it, vi } from "vitest";
const kernel = vi.hoisted(() => ({ runtime: null as Promise<unknown> | null }));
vi.mock("@/lib/editorMeshCore", async (original) => ({ ...(await original<typeof import("@/lib/editorMeshCore")>()), getManifoldRuntime: () => kernel.runtime }));

import { buildPartColoredMeshGeometry, colourInputSteps, getImportedMeshGeometry, PART_COLOR_TRIANGLE_LIMIT } from "@/components/workplane/viewportShapeObjects";
import { groupShowsPartColors } from "@/lib/groupColors";
import { importLylProject } from "@/lib/lylProject";
import { rememberManifoldRuntime } from "@/lib/manifoldHandle";
import { geometryFromOutput, inputBuffers, type ColourInput, type ColourOutput } from "@/lib/partColor/job";
import { colourWorkerHandler, type FromColourWorker, type ToColourWorker } from "@/lib/partColor/protocol";
import { loadTextFonts } from "@/lib/textFonts";
import type { WorkplaneShape } from "@/types/layerling";
import { startKernel } from "../groupIntegrity/support";
import { adversarial, difference, randomGroup, snapshot } from "./harness";
import { KINDS, kindGroup } from "./kinds";

/** Both directions copy-and-detach exactly as postMessage with a transfer list does. */
function throughWorker(input: ColourInput): Promise<ColourOutput> {
  return new Promise((resolve, reject) => {
    const handle = colourWorkerHandler(
      (message: FromColourWorker, transfer) => {
        const received = structuredClone(message, { transfer: transfer ?? [] });
        if (received.type === "result") resolve(received.output);
        else if (received.type === "failed") reject(new Error(received.message));
      },
      () => Promise.resolve(),
    );
    const message: ToColourWorker = { type: "colour", id: 1, input };
    handle(structuredClone(message, { transfer: inputBuffers(input) }));
  });
}

const drain = <T>(steps: Generator<void, T>) => {
  for (;;) {
    const step = steps.next();
    if (step.done) return step.value;
  }
};

async function compare(shape: WorkplaneShape): Promise<string | null> {
  const mesh = shape.importedMesh!;
  const base = getImportedMeshGeometry(mesh);
  const held = () => [mesh.positions.length, mesh.normals?.length ?? 0, base.getAttribute("position").array.byteLength, base.getAttribute("normal")?.array.byteLength ?? 0].join();
  const before = held();
  const expected = buildPartColoredMeshGeometry(mesh, shape.groupedShapes!);
  const input = drain(colourInputSteps(mesh, shape.groupedShapes!));
  if (!input) return expected ? "no job, but there are colours" : null;
  const output = await throughWorker(input);
  if (input.positions.byteLength !== 0) return "the job's input was not transferred";
  const made = geometryFromOutput(base, output);
  if (held() !== before) return "an array of the document or the renderer was emptied";
  // The sources are shared between computations: a second synchronous one must still agree.
  const again = snapshot(buildPartColoredMeshGeometry(mesh, shape.groupedShapes!));
  if (difference(again, snapshot(expected))) return "the synchronous result changed after the job";
  if ((made.userData.splitTriangleCount ?? 0) !== (expected!.userData.splitTriangleCount ?? 0)) return "different cuts";
  if ((made.getAttribute("position") === base.getAttribute("position")) !== (expected!.getAttribute("position") === base.getAttribute("position"))) return "different sharing of the merged mesh's attributes";
  return difference(snapshot(made), snapshot(expected));
}

beforeAll(async () => {
  const runtime = await startKernel();
  kernel.runtime = Promise.resolve(runtime);
  rememberManifoldRuntime(runtime as never);
  await loadTextFonts();
}, 300_000);

describe("the colour worker's results are the synchronous results", () => {
  it("every shape kind", async () => {
    const failures: string[] = [];
    for (const kind of KINDS) {
      const result = await compare(await kindGroup(kind));
      if (result) failures.push(`${kind}: ${result}`);
    }
    expect(failures).toEqual([]);
  }, 600_000);

  it("hard ownership cases and random nested groups", async () => {
    const groups = await adversarial();
    for (let index = 0; index < 40; index += 1) groups.push({ name: `random ${index}`, group: await randomGroup(20261208 + index) });
    const failures: string[] = [];
    for (const { name, group } of groups) {
      const result = await compare(group);
      if (result) failures.push(`${name}: ${result}`);
    }
    expect(failures).toEqual([]);
  }, 600_000);

  it("the comparison is not blind: a source colour changed in the job is noticed", async () => {
    const { group } = (await adversarial())[1];
    const input = drain(colourInputSteps(group.importedMesh!, group.groupedShapes!))!;
    input.sources[0].color = [0, 1, 0];
    const made = geometryFromOutput(getImportedMeshGeometry(group.importedMesh!), await throughWorker(input));
    expect(difference(snapshot(made), snapshot(buildPartColoredMeshGeometry(group.importedMesh!, group.groupedShapes!)))).not.toBeNull();
  });

  const files = (process.env.PART_COLOR_CORPUS ?? "").split(",").filter(Boolean);
  it.skipIf(!files.length)("every Multicolor group of real designs", async () => {
    for (const [number, file] of files.entries()) {
      const read = readFileSync(file);
      const project = await importLylProject(new Uint8Array(read.buffer, read.byteOffset, read.byteLength));
      const visit = (shapes: WorkplaneShape[]): WorkplaneShape[] => shapes.flatMap((shape) => [
        ...(shape.importedMesh && shape.groupedShapes?.length && !shape.hole && groupShowsPartColors(shape) && shape.importedMesh.triangleCount <= PART_COLOR_TRIANGLE_LIMIT ? [shape] : []),
        ...(shape.groupedShapes ? visit(shape.groupedShapes) : []),
      ]);
      const groups = visit(project.shapes);
      const failures: string[] = [];
      for (const shape of groups) {
        const result = await compare(shape);
        if (result) failures.push(result);
      }
      console.info(`[worker] design ${number}: ${groups.length} groups, ${failures.length} differ from the synchronous result`);
      expect(failures).toEqual([]);
    }
  }, 3_600_000);
});
