/* The Inspector offers a linked object only what it can take: place it, turn it, scale it evenly, colour it, lock it. */
import { beforeAll, describe, expect, it } from "vitest";
import { InspectorEngine } from "@/lib/inspector/engine";
import { loadTextFonts } from "@/lib/textFonts";
import { shapeSupportsTaper } from "@/lib/workplaneShapes";
import { FakeEditor } from "../helpers/inspectorFakeEditor";
import { instance, version } from "./fixtures";

beforeAll(async () => { await loadTextFonts(); });

describe("the Inspector on a linked object", () => {
  it("has no rows that would make geometry of this document", async () => {
    const shape = instance(await version([{ at: [0, 0, 0], size: [20, 10, 6] }]), { id: "L" });
    const editor = Object.assign(new FakeEditor([shape], ["L"]), { card: () => ({ status: "applied" as const }), surfaceTools: () => null });
    const rows = new InspectorEngine(editor).describe("L")!;
    const sections = new Set(rows.map((row) => row.section));
    for (const section of ["taper", "twist", "slope", "narrow", "wrap", "texture"]) expect(sections.has(section as never), section).toBe(false);
    for (const id of ["solidHole", "saveDefaults", "resetDefaults", "keepProportions"]) expect(rows.find((row) => row.id === id), id).toBeUndefined();
    for (const id of ["name", "shapeColor", "positionX"]) expect(rows.find((row) => row.id === id), id).toBeDefined();
    expect(shapeSupportsTaper("linked")).toBe(false);
  });
});
