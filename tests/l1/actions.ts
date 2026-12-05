/* The model's operations as the person performs them through the host. */
import type { App, Scene } from "./harness";
import type { ModelState, Op } from "./model";

/**
 * `seen` is what must happen between choosing an object and pressing Delete: a person sees the selection first. (A host message
 * that selects and deletes without it would act on the previous selection; nobody can do that by hand, so it is not tested.)
 */
export async function perform(app: App, step: Op, seen: () => Promise<unknown>) {
  switch (step.op) {
    case "rename": app.rename(step.id, step.name); break;
    case "lock": app.setLocked(step.id, step.value); break;
    case "hide": app.setHidden(step.id, step.value); break;
    case "delete": app.select(step.id); await seen(); app.command("edit.delete"); break;
    case "undo": app.command("edit.undo"); break;
    case "redo": app.command("edit.redo"); break;
  }
}

export const modelView = (scene: Scene): ModelState =>
  Object.entries(scene).map(([id, object]) => ({ id, name: object.name, locked: object.locked, hidden: object.hidden }));
