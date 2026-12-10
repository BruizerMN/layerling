/**
 * What the view shows, judged against the colouring itself: a body of a Multicolor cut group carries either exactly
 * the colours its present shape has, or none at all.
 */
import * as THREE from "three";
import { buildPartColoredMeshGeometry } from "@/components/workplane/viewportShapeObjects";
import type { ThreeState } from "@/components/workplane/ViewportOverlays";
import { groupShowsPartColors } from "@/lib/groupColors";
import { colourSteps, type ColourInput } from "@/lib/partColor/job";
import type { ColourRunner, RunnerEvents, RunnerFactory } from "@/lib/partColor/runners";
import type { WorkplaneShape } from "@/types/layerling";
import { difference, snapshot } from "./harness";

export const viewState = () =>
  ({ scene: new THREE.Scene(), shapeLayer: new THREE.Group(), helperLayer: new THREE.Group(), shapeRecords: new Map(), sectionPlane: null, officialShapeLayerActive: false, needsRender: false }) as unknown as ThreeState;

export const bodyOf = (state: ThreeState, id: string) => {
  let body: THREE.Mesh | null = null;
  state.shapeRecords.get(id)?.object.traverse((node) => {
    if (!body && node instanceof THREE.Mesh && node.userData.shapeSurface) body = node;
  });
  return body as THREE.Mesh | null;
};

export type Shown = "coloured" | "waiting";

/** Throws if any Multicolor cut group on show carries colours other than its own. */
export function check(state: ThreeState, shapes: readonly WorkplaneShape[]): Record<string, Shown> {
  const out: Record<string, Shown> = {};
  for (const shape of shapes) {
    if (shape.hidden || !shape.importedMesh || !shape.groupedShapes?.length) continue;
    const body = bodyOf(state, shape.id);
    if (!body) throw new Error(`${shape.name}: no body`);
    const coloured = Boolean(body.geometry.getAttribute("color"));
    if (!groupShowsPartColors(shape) || shape.hole) {
      if (coloured) throw new Error(`${shape.name}: shows part colours with Multicolor off`);
      continue;
    }
    if (coloured) {
      const wrong = difference(snapshot(body.geometry), snapshot(buildPartColoredMeshGeometry(shape.importedMesh, shape.groupedShapes)), "ignored");
      if (wrong) throw new Error(`${shape.name}: shows colours that are not its own (${wrong})`);
    }
    out[shape.name] = coloured ? "coloured" : "waiting";
  }
  return out;
}

/** A worker that answers when the test says, with the real computation over the job it was given. */
export function heldWorker() {
  const jobs: { id: number; input: ColourInput; events: RunnerEvents }[] = [];
  const cancelled = new Set<number>();
  const factory: RunnerFactory = (events) => ({ kind: "worker", start: (id, input) => void jobs.push({ id, input: structuredClone(input), events }), cancel: (id) => void cancelled.add(id), dispose: () => {} }) as ColourRunner;
  /** Answers the oldest unanswered job, whether or not it was cancelled meanwhile (a late answer). */
  function answer(): boolean {
    const job = jobs.shift();
    if (!job) return false;
    const steps = colourSteps(job.input);
    let step = steps.next();
    while (!step.done) step = steps.next();
    job.events.result(job.id, step.value, 1);
    return true;
  }
  return { factory, jobs, cancelled, answer, crash: () => jobs.shift()?.events.crashed("the test stopped the worker", false) };
}

/** Lets the queue take its turns (it uses timers). */
export const turns = async (count = 8) => {
  for (let index = 0; index < count; index += 1) await new Promise((resolve) => setTimeout(resolve, 0));
};

