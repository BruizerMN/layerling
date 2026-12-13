/** RESEARCH (LSO): resolution, cycles and packaging over an in-memory file system, with injected failures. */
import { describe, expect, it } from "vitest";
import { closureOf, cycleRefusal, folderOf, packageProject, planPackage, resolveLink, type Document, type Files, type Link } from "@/lib/lso/graph";

function memory(start: Record<string, Document>, failOnWrite = 0) {
  const data = new Map<string, Document>(Object.entries(structuredClone(start)));
  const folders = new Set<string>();
  let writes = 0;
  const files: Files = {
    read: (path) => structuredClone(data.get(path) ?? null),
    write: (path, document) => {
      if ((writes += 1) === failOnWrite) throw new Error("disk full");
      data.set(path, structuredClone(document));
    },
    list: (folder) => [...data.keys()].filter((path) => folderOf(path) === folder).sort(),
    makeFolder: (path) => void folders.add(path),
    rename: (from, to) => {
      for (const [path, document] of [...data]) if (path.startsWith(`${from}/`)) { data.set(to + path.slice(from.length), document); data.delete(path); }
      for (const folder of [...folders]) if (folder === from || folder.startsWith(`${from}/`)) { folders.add(to + folder.slice(from.length)); folders.delete(folder); }
    },
    remove: (path) => {
      for (const key of [...data.keys()]) if (key === path || key.startsWith(`${path}/`)) data.delete(key);
      for (const folder of [...folders]) if (folder === path || folder.startsWith(`${path}/`)) folders.delete(folder);
    },
    exists: (path) => data.has(path) || folders.has(path),
  };
  return { files, data, folders };
}

const doc = (id: string, links: Link[] = [], design = `${id}-d1`, published = `${id}-p1`): Document => ({ documentId: id, revisionId: `${id}-r`, designContentHash: design, publishedContentHash: published, links });
const link = (target: Document, path: string, key = target.documentId): Link => ({ key, accepted: { documentId: target.documentId, designContentHash: target.designContentHash, publishedContentHash: target.publishedContentHash }, closure: closureOf(target.links), hint: { path } });
const ids = () => { let n = 0; return () => `new-${(n += 1)}`; };

// A window used by a wall, the wall and the window used by the station.
const window_ = doc("window");
const wall = doc("wall", [link(window_, "/lib/Window.hly")]);
const station = doc("station", [link(wall, "/lib/Wall.hly"), link(window_, "/lib/Window.hly")]);
const library = { "/work/Station.hly": station, "/lib/Wall.hly": wall, "/lib/Window.hly": window_ };

describe("finding a linked document", () => {
  const master = doc("m", [link(window_, "/lib/Window.hly")]);
  const at = (files: Record<string, Document>) => resolveLink(memory({ "/work/M.hly": master, ...files }).files, "/work/M.hly", master.links[0]);

  it("goes by identity, never by name: a moved file is found, a stranger in its place is not used", () => {
    expect(at({ "/lib/Window.hly": window_ }).status).toBe("current");
    expect(at({ "/work/Links/Renamed.hly": window_ })).toMatchObject({ status: "current", path: "/work/Links/Renamed.hly" });
    expect(at({ "/lib/Window.hly": doc("other") })).toEqual({ status: "missing", strangers: ["/lib/Window.hly"] });
  });
  it("tells a visible change from one that does not show", () => {
    expect(at({ "/lib/Window.hly": doc("window", [], "window-d2", "window-p2") }).status).toBe("changed");
    expect(at({ "/lib/Window.hly": doc("window", [], "window-d2") }).status).toBe("design-only");
  });
  it("leaves copies that differ for the person to choose between", () => {
    expect(at({ "/work/A.hly": window_, "/work/B.hly": doc("window", [], "d9", "p9") }).status).toBe("ambiguous");
    expect(at({ "/work/A.hly": window_, "/work/B.hly": window_ }).status).toBe("current");
  });
});

describe("circles", () => {
  it("refuses itself and anything that already uses it, from the published lists alone", () => {
    expect(cycleRefusal(wall, wall)).toMatch(/itself/);
    expect(cycleRefusal(window_, station)).toMatch(/circle/);
    expect(cycleRefusal(station, window_)).toBeNull();
  });
  it("made behind its back (two files edited apart) end in a problem, not a recursion", () => {
    const a = doc("a");
    const b = doc("b", [link(a, "/x/A.hly")]);
    const looped = doc("a", [link(b, "/x/B.hly")]);
    const { files } = memory({ "/x/A.hly": looped, "/x/B.hly": b });
    expect(planPackage(files, "/x/A.hly", "P").problems.map((entry) => entry.problem)).toEqual(["circular"]);
  });
});

describe("Package Project", () => {
  it("is self-contained, flat and deduplicated, with fresh identities, and leaves the originals alone", () => {
    const { files, data, folders } = memory(library);
    const before = JSON.stringify([...data]);
    const { written } = packageProject(files, "/work/Station.hly", "/out", "Depot", { newId: ids() });
    expect(written).toEqual(["/out/Depot/Depot.hly", "/out/Depot/Links/Wall.hly", "/out/Depot/Links/Window.hly"]);
    expect(folders.has("/out/Depot/Links")).toBe(true);
    expect(JSON.stringify([...data].filter(([path]) => !path.startsWith("/out/")))).toBe(before);
    const originals = new Set(["station", "wall", "window"]);
    const copies = written.map((path) => data.get(path)!);
    for (const copy of copies) {
      expect(originals.has(copy.documentId)).toBe(false);
      for (const entry of [...copy.links.map((l) => l.accepted), ...copy.links.flatMap((l) => l.closure)]) expect(originals.has(entry.documentId)).toBe(false);
      expect(copy.links.every((l) => l.hint.packageLocal && !l.hint.path.startsWith("/"))).toBe(true);
    }
    // The library gone, the package still resolves.
    files.remove("/lib");
    for (const path of written) for (const l of data.get(path)!.links) expect(resolveLink(files, path, l).status).toBe("current");
  });

  it("makes an empty Links folder for a document with no links", () => {
    const { files, folders } = memory({ "/work/Solo.hly": doc("solo") });
    expect(packageProject(files, "/work/Solo.hly", "/out", "Solo", { newId: ids() }).written).toEqual(["/out/Solo/Solo.hly"]);
    expect(folders.has("/out/Solo/Links")).toBe(true);
  });

  it("keeps apart two different documents with the same filename", () => {
    const one = doc("one");
    const two = doc("two");
    const top = doc("top", [link(one, "/a/Window.hly"), link(two, "/b/Window.hly")]);
    const { files } = memory({ "/work/T.hly": top, "/a/Window.hly": one, "/b/Window.hly": two });
    expect(packageProject(files, "/work/T.hly", "/out", "T", { newId: ids() }).written.slice(1)).toEqual(["/out/T/Links/Window.hly", "/out/T/Links/Window 2.hly"]);
  });

  it.each([
    ["a linked document is missing at depth", { "/lib/Window.hly": undefined }, /missing/],
    ["a linked document visibly changed", { "/lib/Wall.hly": doc("wall", wall.links, "wall-d2", "wall-p2") }, /changed/],
    ["a change that does not show was not accepted", { "/lib/Wall.hly": doc("wall", wall.links, "wall-d2") }, /do not affect/],
  ])("refuses when %s, and writes nothing", (_name, change, message) => {
    const start = Object.fromEntries(Object.entries({ ...library, ...change }).filter(([, value]) => value)) as Record<string, Document>;
    const { files, data } = memory(start);
    expect(() => packageProject(files, "/work/Station.hly", "/out", "Depot", { newId: ids() })).toThrow(message);
    expect([...data.keys()].filter((path) => path.startsWith("/out"))).toEqual([]);
  });

  it("uses the current version of a change that does not show, when asked to, and still verifies", () => {
    const { files } = memory({ ...library, "/lib/Wall.hly": doc("wall", wall.links, "wall-d2") });
    expect(packageProject(files, "/work/Station.hly", "/out", "Depot", { newId: ids(), useCurrent: true }).written).toHaveLength(3);
  });

  it.each([1, 2, 3])("leaves no partial folder when write %i fails", (at) => {
    const { files, data, folders } = memory(library, at);
    expect(() => packageProject(files, "/work/Station.hly", "/out", "Depot", { newId: ids() })).toThrow("disk full");
    expect([...data.keys(), ...folders].filter((path) => path.startsWith("/out"))).toEqual([]);
  });

  it("never writes over something that is already there", () => {
    const { files } = memory({ ...library, "/out/Depot": doc("x") });
    expect(() => packageProject(files, "/work/Station.hly", "/out", "Depot", { newId: ids() })).toThrow(/already there/);
  });
});
