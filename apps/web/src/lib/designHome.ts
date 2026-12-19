import { readHomeView, writeHomeView, readStartView, type DesignView } from "@/lib/designView";

/**
 * 0.5.4 Custom Home View: which design's Home view the camera's Home goes back to. The viewport binds the design it shows (`bindDesignHome`); `Home` (cameraRig `resetCamera`) asks
 * `homeViewFor()`: this design's own Home view, else the app-wide start view (#853), else the standard one (null). Setting or resetting writes the design's store (saved with the
 * document, part of what makes it modified) and tells whoever shows whether a custom Home exists.
 */
let boundProjectId: string | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((listener) => listener());

export function bindDesignHome(projectId: string | null) {
  if (boundProjectId === projectId) return;
  boundProjectId = projectId;
  emit();
}
export const subscribeDesignHome = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
export const designHomeView = (): DesignView | null => readHomeView(boundProjectId);
export const hasDesignHome = (): boolean => designHomeView() !== null;
/** What Home goes back to now: the design's own view, else the app-wide start view, else null (the standard view). */
export const homeViewFor = (): DesignView | null => designHomeView() ?? readStartView();

export function setDesignHome(view: DesignView): boolean {
  if (!boundProjectId) return false;
  writeHomeView(boundProjectId, view);
  emit();
  return true;
}
export function resetDesignHome(): boolean {
  if (!boundProjectId) return false;
  const had = hasDesignHome();
  writeHomeView(boundProjectId, null);
  emit();
  return had;
}
