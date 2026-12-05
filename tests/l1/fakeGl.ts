/*
 * No WebGL here. Only three.js's renderer is replaced, so the REAL viewport component (and the web Inspector it draws) runs; it
 * simply never puts pixels anywhere. Use: vi.mock("three", async (original) => (await import("./fakeGl")).fakeThree(original));
 */
export class FakeRenderer {
  domElement: HTMLCanvasElement;
  shadowMap = { enabled: false, type: 0, needsUpdate: false, autoUpdate: true };
  capabilities = { isWebGL2: true, getMaxAnisotropy: () => 1, maxTextureSize: 4096, maxSamples: 4 };
  info = { render: { calls: 0, triangles: 0 }, memory: { geometries: 0, textures: 0 } };
  outputColorSpace = "srgb";
  toneMapping = 0;
  toneMappingExposure = 1;
  localClippingEnabled = false;
  autoClear = true;
  sortObjects = true;
  clippingPlanes: unknown[] = [];
  constructor(parameters: { canvas?: HTMLCanvasElement } = {}) {
    this.domElement = parameters.canvas ?? document.createElement("canvas");
  }
  private size = { width: 800, height: 600 };
  setSize(width: number, height: number) { this.size = { width, height }; }
  getSize(target: { set(x: number, y: number): unknown }) { target.set(this.size.width, this.size.height); return target; }
  getDrawingBufferSize(target: { set(x: number, y: number): unknown }) { target.set(this.size.width, this.size.height); return target; }
  getPixelRatio() { return 1; }
  setPixelRatio() {}
  setViewport() {}
  setScissor() {}
  setScissorTest() {}
  setClearColor() {}
  getClearColor(target: unknown) { return target; }
  getClearAlpha() { return 0; }
  setClearAlpha() {}
  setRenderTarget() {}
  getRenderTarget() { return null; }
  setAnimationLoop() {}
  render() {}
  compile() {}
  clear() {}
  clearDepth() {}
  dispose() {}
  forceContextLoss() {}
  getContext() { return {}; }
  readRenderTargetPixels() {}
}

export async function fakeThree(original: <T>() => Promise<T>) {
  const actual = await original<Record<string, unknown>>();
  return { ...actual, WebGLRenderer: FakeRenderer };
}
