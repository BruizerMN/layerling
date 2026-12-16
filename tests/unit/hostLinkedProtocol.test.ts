/* The `linkedObjects.v1` fixtures shared with the native app: what the page accepts from the host, and the shape of what it says. */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { commandChanges } from "@/lib/host/commandOrder";
import { parseHostEvent, type HostEvent } from "@/lib/host/hostProtocol";
import { linkSummary, openedSource } from "@/lib/lso/hostSession";
import { instance, linkOf, version } from "./lso/fixtures";

const dir = path.resolve(__dirname, "../../apps/web/src/lib/host/fixtures/linked");
const fx = (name: string) => JSON.parse(readFileSync(path.join(dir, name), "utf8"));
const events = readdirSync(dir).filter((name) => name.endsWith(".event.json"));
const parsed = (value: unknown) => parseHostEvent(value) as HostEvent | { invalid: string };
const changed = (name: string, patch: (payload: any) => void) => {
  const event = fx(name);
  patch(event.payload);
  return parsed(event);
};

describe("linkedObjects.v1 messages", () => {
  it.each(events)("%s is accepted as written", (name) => {
    const event = fx(name);
    expect(parsed(event)).toEqual(event);
  });

  it("orders the changes behind pending edits and leaves the rest alone", () => {
    const changes = (name: string) => commandChanges(parsed(fx(name)) as HostEvent);
    expect(["apply.insert", "apply.update", "setUpdateMode"].map((name) => changes(`${name}.event.json`))).toEqual([true, true, true]);
    expect(["open", "release", "state", "packageRead", "packageCopy", "packageCancel", "extract", "extractCancel"].map((name) => changes(`${name}.event.json`))).toEqual([null, null, null, null, null, null, null, null]);
  });

  it.each([
    ["an operation on an opened file without one", "apply.insert.event.json", (p: any) => delete p.opened],
    ["an update without the source's revision", "apply.update.event.json", (p: any) => delete p.operation.sourceRevisionId],
    ["an update without the established flag", "apply.update.event.json", (p: any) => delete p.operation.establishedSource],
    ["an empty instance list", "apply.relink.event.json", (p: any) => (p.operation.ids = [])],
    ["a Locate without a hint", "apply.locate.event.json", (p: any) => delete p.operation.hint],
    ["an unknown operation", "apply.locate.event.json", (p: any) => (p.operation.kind = "embed")],
    ["a confirmation that names no holders", "apply.update.event.json", (p: any) => (p.confirmed = [{ id: "x" }])],
    ["an unknown status", "state.event.json", (p: any) => (p.status = "fine")],
    ["a plan with an identity that is no UUID", "packageCopy.event.json", (p: any) => (p.plan.newDocumentId = "x")],
    ["a plan naming no path", "packageCopy.event.json", (p: any) => delete p.plan.references[Object.keys(p.plan.references)[0]].relativePath],
    ["a link's target naming no path", "packageCopy.links.event.json", (p: any) => delete p.plan.links["link-2"].relativePath],
    ["a link's target with an identity that is no UUID", "packageCopy.links.event.json", (p: any) => (p.plan.links["link-2"].newDocumentId = "x")],
    ["a link's target with a dependency that names no hash", "packageCopy.links.event.json", (p: any) => delete p.plan.links["link-2"].dependencies[0].designContentHash],
    ["links that are a list", "packageCopy.links.event.json", (p: any) => (p.plan.links = ["link-2"])],
    ["a copy without an upload token", "packageCopy.event.json", (p: any) => delete p.uploadToken],
    ["an extraction without an upload token", "extract.event.json", (p: any) => delete p.uploadToken],
    ["an extraction without a new identity", "extract.event.json", (p: any) => delete p.fileIdentity],
    ["an extraction with a destination that is no object", "extract.event.json", (p: any) => (p.destination = "/somewhere/x")],
    ["a conversion naming no extraction", "apply.convert.event.json", (p: any) => delete p.operation.extract],
    ["a conversion naming no group", "apply.convert.event.json", (p: any) => delete p.operation.groupId],
    ["a resource that is no file", "open.event.json", (p: any) => (p.file = { kind: "untitled" })],
    ["a compile bound of a few milliseconds", "open.compile.event.json", (p: any) => (p.compile.budgetMs = 5)],
    ["a compile that is no object", "open.compile.event.json", (p: any) => (p.compile = true)],
  ])("refuses %s", (_label, name, patch) => {
    expect(changed(name, patch)).toHaveProperty("invalid");
  });

  it("describes links and opened files with the fields the fixtures show, never a source as documentId", async () => {
    const accepted = await version([{ at: [0, 0, 0], size: [10, 10, 10] }]);
    const [entry] = linkSummary([instance(accepted)], { [linkOf(accepted)]: { absolutePath: "/a.hly" } });
    expect(Object.keys(entry).sort()).toEqual(Object.keys(fx("needed.request.json").payload.links[0]).sort());
    expect(Object.keys(openedSource(accepted)).sort()).toEqual(Object.keys(fx("opened.request.json").payload.source).sort());
    expect(entry).not.toHaveProperty("documentId");
  });
});
