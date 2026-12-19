// @vitest-environment jsdom
/*
 * 0.5.4: the Handles choice of the Rotation section, through the real native bridge and editor. It is a preference of the app: choosing it moves no object,
 * writes no history step and does not mark the design as changed.
 */
import { afterEach, describe, expect, it } from "vitest";
import { getRotationFrame, resetRotationFrameCache, setRotationFrame } from "@/lib/rotationFrame";
import { App, box } from "./harness";

let app: App;
afterEach(() => { app?.close(); setRotationFrame("global"); resetRotationFrameCache(); });
const changes = () => app.posts.filter((post) => post.type === "document.changed").map((post) => post.payload);
const rows = () => [...app.posts].reverse().find((post) => post.type === "inspector.context")!.payload.rows as Array<Record<string, any>>;

async function opened(extra: Record<string, unknown> = {}) {
  app = await App.open([box("A", { x: -40, rotationX: 90, ...extra } as never), box("B")]);
  app.select("A");
  app.send("inspector.watch", { watching: true, handles: ["object"] });
  await app.settle(500);
}

describe("the Handles row in the real editor", () => {
  it("is the first row of the Rotation section, Global, and a choice moves nothing: no change mark, no Undo step, the scene is as saved", async () => {
    await opened();
    const rotation = rows().filter((row) => row.section === "rotation");
    expect(rotation[0]).toMatchObject({ id: "rotationFrame", type: "select", value: "global", enabled: true, segmented: true });
    const saved = await app.save("save");
    app.send("document.saved", { saveId: "s1", revision: saved.revision, signature: saved.signature, fileName: "L1" });
    await app.settle(200);
    const revision = changes().at(-1)?.revision;
    const op = app.inspector("A", "rotationFrame", "choose", { value: "local" });
    const ack = await app.ack(op);
    expect(ack.status).toBe("applied");
    expect(ack.row?.value).toBe("local");
    await app.settle(300);
    expect(getRotationFrame()).toBe("local");
    expect(changes().at(-1)?.revision).toBe(revision);
    expect(changes().at(-1)?.dirty ?? false).toBe(false);
    expect(await app.scene()).toEqual(saved.scene);
    await app.undo();
    expect(await app.scene()).toEqual(saved.scene);
  });

  it("stays available when the object is locked, while its rotation fields are not", async () => {
    await opened({ locked: true });
    expect(rows().find((row) => row.id === "rotationFrame")?.enabled).toBe(true);
    expect(rows().find((row) => row.id === "rotateX")?.enabled).toBe(false);
  });
});
