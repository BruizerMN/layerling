// @vitest-environment jsdom
/*
 * The editor as it starts for a person: nothing configures the colouring. A Worker exists but its file never loads, so the
 * queue must fall back to the page's own thread and every colour still arrives. With the escape hatch, nothing is queued.
 */
import manifoldModule from "manifold-3d";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  // Only the colour worker is stood in for: it fails to load, as a missing or foreign worker file does.
  (globalThis as { Worker?: unknown }).Worker = class {
    onmessage: unknown = null;
    onerror: ((event: unknown) => void) | null = null;
    onmessageerror: unknown = null;
    constructor() {
      setTimeout(() => this.onerror?.({ message: "the worker file did not load", preventDefault() {} }), 0);
    }
    postMessage() {}
    terminate() {}
    addEventListener(type: string, listener: (event: unknown) => void) {
      if (type === "error") this.onerror = listener;
    }
    removeEventListener() {}
  };
});

import { App } from "./harness";
import { partColorDiagnostics } from "@/components/workplane/viewportShapeObjects";
import { buildGroupedShapeFromSelection } from "@/lib/editorBooleans";
import { rememberManifoldRuntime } from "@/lib/manifoldHandle";
import type { WorkplaneShape } from "@/types/layerling";

let app: App;
afterEach(() => app?.close());

const part = (id: string, x: number, color: string, more: Partial<WorkplaneShape> = {}) =>
  ({ id, name: id, kind: "box", color, x, z: 0, elevation: 0, size: 20, width: 20, depth: 20, height: 20, rotation: 0, ...more }) as WorkplaneShape;

describe("Multicolor colouring as the editor starts", () => {
  it("is behind the view by default, and a worker that cannot load leaves no colour missing", async () => {
    const runtime = await manifoldModule();
    runtime.setup();
    rememberManifoldRuntime(runtime);
    expect(partColorDiagnostics().enabled).toBe(true);
    const built = await buildGroupedShapeFromSelection([part("a", 0, "#d41741"), part("b", 10, "#0098c7"), part("h", 5, "#888888", { hole: true, width: 4, depth: 60, height: 4, elevation: 8 })], 100_000);
    app = await App.open([{ ...built.group!, id: "A", name: "A", multicolor: true }]);
    for (let round = 0; round < 40 && (partColorDiagnostics().queue?.delivered ?? 0) === 0; round += 1) await app.settle(250);
    const queue = partColorDiagnostics().queue!;
    expect([queue.delivered > 0, queue.rejectedStale, queue.queued, queue.active, queue.failedKeys]).toEqual([true, 0, 0, 0, 0]);
    expect(queue.runner).not.toBe("worker");
  });
});
