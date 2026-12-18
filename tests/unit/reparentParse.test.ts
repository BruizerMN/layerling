import { describe, expect, it } from "vitest";
import { parseObjectsInvoke } from "@/lib/host/nativeObjects";

describe("objects.invoke reparent (parsing)", () => {
  it("takes ids and a destination; anything else is dropped", () => {
    expect(parseObjectsInvoke("reparent", { ids: ["a"], to: "top" })).toEqual({ op: "reparent", ids: ["a"], to: "top" });
    expect(parseObjectsInvoke("reparent", { ids: ["a", "b"] })).toEqual({ op: "reparent", ids: ["a", "b"], to: "top" });
    expect(parseObjectsInvoke("reparent", { ids: ["a"], to: { up: 2 }, beforeId: "z" })).toEqual({ op: "reparent", ids: ["a"], to: { up: 2 }, beforeId: "z" });
    expect(parseObjectsInvoke("reparent", { ids: ["a"], to: { ancestor: "g" } })).toEqual({ op: "reparent", ids: ["a"], to: { ancestor: "g" } });
    expect(parseObjectsInvoke("reparent", { ids: [], to: "top" })).toBeNull();
    expect(parseObjectsInvoke("reparent", { ids: ["a"], to: { up: 0 } })).toBeNull();
    expect(parseObjectsInvoke("reparent", { ids: [1], to: "top" })).toBeNull();
    expect(parseObjectsInvoke("reparent", { ids: ["a"], to: { nope: true } })).toBeNull();
  });
});
