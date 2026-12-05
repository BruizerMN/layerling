// @vitest-environment jsdom
import { afterEach, describe, it } from "vitest";
import { App, box } from "./harness";

let app: App;
afterEach(() => app?.close());
const say = (t: string) => process.stdout.write(`TEST ${t}\n`);

describe("probe", () => {
  it("objects tree and visual groups", async () => {
    app = await App.open([box("A", { x: -40 }), box("B"), box("C", { x: 40 })]);
    app.send("objects.watch", { watching: true });
    app.send("visualGroups.watch", { watching: true });
    app.send("ribbon.native", { enabled: true }); await app.settle(300);
    app.select("A", "B"); await app.settle(200);
    app.send("ribbon.invoke", { toolId: "group" }); await app.settle(2500);
    const g = (await app.save()).ids.find((id) => id.startsWith("group-"))!;
    app.send("objects.invoke", { op: "openGroup", args: { rootId: g, indices: [] } }); await app.settle(2000);
    say(`tree ${JSON.stringify(app.posts.filter((p) => p.type === "objects.tree" || p.type === "objects.patch").at(-1)).slice(0, 900)}`);
    app.send("visualGroups.invoke", { op: "create", args: { name: "V" } }); await app.settle(500);
    say(`vg ${JSON.stringify(app.posts.filter((p) => p.type.startsWith("visualGroups")).at(-1)).slice(0, 500)}`);
  });
});
