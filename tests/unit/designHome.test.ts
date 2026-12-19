// @vitest-environment jsdom
import * as THREE from "three";
import { afterEach, describe, expect, it } from "vitest";
import { resetCamera, CAMERA_HOME } from "@/components/workplane/cameraRig";
import { bindDesignHome, hasDesignHome, resetDesignHome, setDesignHome, homeViewFor } from "@/lib/designHome";
import { transientProjectId } from "@/lib/host/transientProject";
import { writeStartView, type DesignView } from "@/lib/designView";

const rig = () => {
  const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 10000);
  camera.position.set(1, 2, 3);
  const controls = { target: new THREE.Vector3(), update: () => undefined };
  const renderer = { domElement: { clientWidth: 800, clientHeight: 600 } };
  return { camera, controls, renderer, cameraTurn: null, focusReach: null } as never as Parameters<typeof resetCamera>[0] & { camera: THREE.PerspectiveCamera; controls: { target: THREE.Vector3 } };
};
const back: DesignView = { orthographic: false, position: [-118, 96, -118], target: [0, 0, 0], up: [0, 1, 0], zoom: 1 };
const start: DesignView = { orthographic: false, position: [0, 200, 1], target: [0, 0, 0], up: [0, 1, 0], zoom: 1 };

afterEach(() => { resetDesignHome(); bindDesignHome(null); writeStartView(null); });

describe("Home resolves design -> app start view -> standard", () => {
  it("the standard Home when nothing is set", () => {
    bindDesignHome(transientProjectId("d1"));
    const state = rig();
    resetCamera(state);
    expect(state.camera.position.distanceTo(CAMERA_HOME)).toBeLessThan(1e-9);
    expect(hasDesignHome()).toBe(false);
  });
  it("the design's own view wins over the app start view; resetting it falls back to the start view, then the standard", () => {
    bindDesignHome(transientProjectId("d2"));
    writeStartView(start);
    expect(setDesignHome(back)).toBe(true);
    const state = rig();
    resetCamera(state);
    expect(state.camera.position.toArray()).toEqual([-118, 96, -118]);
    expect(homeViewFor()?.position).toEqual([-118, 96, -118]);
    expect(resetDesignHome()).toBe(true);
    resetCamera(state);
    expect(state.camera.position.toArray()).toEqual([0, 200, 1]);
    writeStartView(null);
    resetCamera(state);
    expect(state.camera.position.distanceTo(CAMERA_HOME)).toBeLessThan(1e-9);
  });
  it("one design's Home is not another's", () => {
    bindDesignHome(transientProjectId("d3"));
    setDesignHome(back);
    bindDesignHome(transientProjectId("d4"));
    expect(hasDesignHome()).toBe(false);
    bindDesignHome(transientProjectId("d3"));
    expect(hasDesignHome()).toBe(true);
    resetDesignHome();
  });
  it("a view that cannot look anywhere is not stored", () => {
    bindDesignHome(transientProjectId("d5"));
    setDesignHome({ ...back, position: [0, 0, 0] });
    expect(hasDesignHome()).toBe(false);
  });
});
