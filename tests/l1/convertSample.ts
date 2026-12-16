/*
 * A small design for the conversion tests, made with the editor's own commands: two groups ("Alpha Group", multicolour, and "Beta Group",
 * which is in a Visual Group) and a loose box. Synthetic, so the tests need no file from anywhere.
 */
import { importLylProject } from "@/lib/lylProject";
import type { WorkplaneShape } from "@/types/layerling";
import { App, box } from "./harness";

export type SampleDesign = { shapes: WorkplaneShape[]; assets: never[]; visualGroups: unknown };

async function make(): Promise<SampleDesign> {
  const app = await App.open([
    box("P1", { kind: "pyramid", color: "#d41721" } as never),
    box("P2", { kind: "pyramid", x: 26, z: 8, height: 14, color: "#0098c7" } as never),
    box("P3", { x: 8, z: 30, height: 9, color: "#6e2786" }),
    box("Q1", { x: 90, z: -40, height: 11 }),
    box("Q2", { x: 104, z: -32, height: 16 }),
    box("Loose", { x: -90, z: 60 }),
  ]);
  const shapesNow = async () => (await importLylProject((await app.save()).bytes)).shapes as WorkplaneShape[];
  const group = async (ids: string[], name: string) => {
    app.select(...ids);
    await app.settle(400);
    app.send("ribbon.invoke", { toolId: "group" });
    await app.settle(3000);
    const made = (await shapesNow()).find((shape) => shape.groupedShapes?.length && !["Alpha Group", "Beta Group"].includes(shape.name));
    if (!made) throw new Error(`sample: ${name} was not made`);
    app.rename(made.id, name);
    await app.settle(400);
  };
  try {
    app.send("ribbon.native", { enabled: true });
    await app.settle(400);
    await group(["P1", "P2", "P3"], "Alpha Group");
    await group(["Q1", "Q2"], "Beta Group");
    const shapes = (await shapesNow()).map((shape) => (shape.name === "Alpha Group" ? { ...shape, multicolor: true } : shape));
    const beta = shapes.find((shape) => shape.name === "Beta Group")!;
    return { shapes, assets: [], visualGroups: { items: [{ id: "vg-00000000-0000-4000-8000-000000000001", name: "Sample", items: [{ object: beta.id }] }] } };
  } finally {
    app.close();
  }
}

let made: Promise<SampleDesign> | null = null;
/** Made once for a test file; every caller gets its own copy. */
export async function sampleDesign(): Promise<SampleDesign> {
  made ??= make();
  return structuredClone(await made);
}
