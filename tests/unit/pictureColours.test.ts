/** An exported picture waits for the Multicolour colours, can be given up, is refused for another state, and never passes off a failure (0.4.2). */
import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { pictureColourState } from "@/components/workplane/viewportShapeObjects";
import { waitForPictureColours, type PictureColours } from "@/lib/pictureColours";

const script = (states: PictureColours[], extra: { changedAt?: number; cancelledAt?: number } = {}) => {
  let step = 0;
  const seen: string[] = [];
  return {
    seen,
    run: () => waitForPictureColours({
      colours: () => states[Math.min(step, states.length - 1)],
      changed: () => extra.changedAt !== undefined && step >= extra.changedAt,
      cancelled: () => extra.cancelledAt !== undefined && step >= extra.cancelledAt,
      progress: ({ done, total }) => seen.push(`${done}/${total}`),
      pause: async () => void (step += 1),
    }),
  };
};
const waiting = (pending: number, failed = 0) => ({ pending, failed });

describe("waiting for the colours of a picture", () => {
  it("takes it at once when everything is coloured", async () => {
    const s = script([waiting(0)]);
    expect(await s.run()).toEqual({ outcome: "ready" });
    expect(s.seen).toEqual([]);
  });
  it("waits, telling how far it is", async () => {
    const s = script([waiting(3), waiting(2), waiting(0)]);
    expect(await s.run()).toEqual({ outcome: "ready" });
    expect(s.seen).toEqual(["0/3", "1/3"]);
  });
  it("can be given up", async () => {
    expect(await script([waiting(3)], { cancelledAt: 2 }).run()).toEqual({ outcome: "cancelled" });
  });
  it("is not taken of another state than the one asked for, even if that one is ready", async () => {
    expect(await script([waiting(2), waiting(0)], { changedAt: 1 }).run()).toEqual({ outcome: "changed" });
  });
  it("is refused when colours cannot be worked out, once nothing else is awaited", async () => {
    expect(await script([waiting(2, 1), waiting(0, 1)]).run()).toEqual({ outcome: "failed", count: 1 });
  });
});

describe("what is still to be coloured on show", () => {
  const body = (data: Record<string, unknown>, visible = true) => {
    const mesh = new THREE.Mesh();
    Object.assign(mesh.userData, data);
    mesh.visible = visible;
    return mesh;
  };
  it("counts waiting and failed bodies that would be in the picture, and no hidden ones", () => {
    const root = new THREE.Group();
    const hidden = new THREE.Group();
    hidden.visible = false;
    hidden.add(body({ partColorsPending: true }));
    root.add(body({ partColorsPending: true }), body({ partColorsPending: true, partColorsUnavailable: true }), body({ partColorsPending: true }, false), body({}), hidden);
    expect(pictureColourState(root)).toEqual({ pending: 1, failed: 1 });
  });
});
