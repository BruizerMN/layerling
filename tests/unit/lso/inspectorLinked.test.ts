/* The Inspector offers a linked object only what it can take: place it, turn it, scale it evenly, colour it, lock it. */
import { beforeAll, describe, expect, it } from "vitest";
import { InspectorEngine } from "@/lib/inspector/engine";
import { loadTextFonts } from "@/lib/textFonts";
import { forgetLinkStatuses, setLinkStatus } from "@/lib/lso/warnings";
import { shapeSupportsTaper } from "@/lib/workplaneShapes";
import { FakeEditor } from "../helpers/inspectorFakeEditor";
import { instance, version } from "./fixtures";

beforeAll(async () => { await loadTextFonts(); });

describe("the Inspector on a linked object", () => {
  it("control: an ordinary box does offer Keep proportions, so its absence on a link means something", async () => {
    const editor = Object.assign(new FakeEditor([{ id: "B", name: "B", kind: "box", color: "#cc4433", x: 0, z: 0, size: 20, width: 20, depth: 20, height: 20, rotation: 0 } as never], ["B"]), { card: () => ({ status: "applied" as const }), surfaceTools: () => null, setProportionLock: () => undefined });
    const keep = new InspectorEngine(editor).describe("B")!.find((row) => row.id === "keepProportions")!;
    expect([keep.enabled, keep.hint]).toEqual([true, undefined]);
  });

  it("has no rows that would make geometry of this document", async () => {
    const shape = instance(await version([{ at: [0, 0, 0], size: [20, 10, 6] }]), { id: "L" });
    const editor = Object.assign(new FakeEditor([shape], ["L"]), { card: () => ({ status: "applied" as const }), surfaceTools: () => null, setProportionLock: () => undefined });
    const rows = new InspectorEngine(editor).describe("L")!;
    const sections = new Set(rows.map((row) => row.section));
    for (const section of ["taper", "twist", "slope", "narrow", "wrap", "texture"]) expect(sections.has(section as never), section).toBe(false);
    for (const id of ["solidHole", "saveDefaults", "resetDefaults"]) expect(rows.find((row) => row.id === id), id).toBeUndefined();
    // Keep proportions stays, as it is for everything else, but is on and out of reach: proportional scaling is mandatory here.
    const keep = rows.find((row) => row.id === "keepProportions")!;
    expect([keep.type, keep.value, keep.enabled, keep.hint]).toEqual(["toggle", true, false, "Smart Objects must retain their proportions."]);
    for (const id of ["name", "shapeColor", "positionX"]) expect(rows.find((row) => row.id === id), id).toBeDefined();
    expect(shapeSupportsTaper("linked")).toBe(false);
  });

  it("says what it is linked to, whether the source is there, how it updates and how it scales (read only)", async () => {
    const shape = instance(await version([{ at: [0, 0, 0], size: [20, 10, 6] }]), { id: "L", scale: 1.5 });
    const link = shape.linked!.link;
    const editor = Object.assign(new FakeEditor([shape], ["L"]), { linkInfo: () => ({ sourceName: "Station", updateMode: "manual" as const }) });
    const engine = new InspectorEngine(editor);
    const text = () => Object.fromEntries(engine.describe("L")!.filter((row) => row.id.startsWith("linked.")).map((row) => [row.id, [String(row.value), row.tone]]));
    try {
      expect(text()["linked.sourceName"][0]).toBe("Linked from Station.");
      expect(text()["linked.updateMode"][0]).toBe("Updates: only when you choose to.");
      expect(text()["linked.scale"][0]).toContain("150%");
      expect(text()["linked.state"]).toBeUndefined();        // the host has not said anything yet
      setLinkStatus(link, "available");
      expect(text()["linked.state"]).toEqual(["The source file is available.", undefined]);
      setLinkStatus(link, "missing");
      expect(text()["linked.state"][1]).toBe("warning");
      expect(text()["linked.state"][0]).toContain("last accepted version");
    } finally {
      forgetLinkStatuses();
    }
    // Nothing of these rows can be edited: they are notes.
    expect(engine.describe("L")!.filter((row) => row.id.startsWith("linked.")).every((row) => row.type === "note")).toBe(true);
  });

  it("says it in a section of its own, Smart Object, directly after General, warnings included; an ordinary object has no such section", async () => {
    const shape = instance(await version([{ at: [0, 0, 0], size: [20, 10, 6], appearance: "unavailable" }]), { id: "L" });
    const editor = Object.assign(new FakeEditor([shape], ["L"]), { linkInfo: () => ({ sourceName: "Alt.hly", updateMode: "automatic" as const }) });
    const rows = new InspectorEngine(editor).describe("L")!;
    const linked = rows.filter((row) => row.id.startsWith("linked."));
    expect(linked.map((row) => row.id)).toContain("linked.colours");
    expect(new Set(linked.map((row) => `${row.section}|${row.sectionTitle}`))).toEqual(new Set(["smartObject|Smart Object"]));
    expect(rows.filter((row) => row.section === "smartObject")).toHaveLength(linked.length);
    const sections = [...new Set(rows.map((row) => row.section))];
    expect(sections.indexOf("smartObject")).toBe(sections.indexOf("general") + 1);
    const plain = new FakeEditor([{ id: "B", name: "B", kind: "box", color: "#cc4433", x: 0, z: 0, size: 20, width: 20, depth: 20, height: 20, rotation: 0 } as never], ["B"]);
    expect(new InspectorEngine(plain).describe("B")!.some((row) => row.section === "smartObject")).toBe(false);
  });
});
