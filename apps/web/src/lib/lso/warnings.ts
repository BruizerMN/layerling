/**
 * The warning look of linked objects: a neutral hatch on what cannot be trusted to be what the source shows, either a link
 * whose file cannot be found or read, or a body published without its colours (brief §9, §14). It is drawn by the shader
 * and nowhere else: nothing about the document, a publication or an export knows of it, and pictures leave it out.
 *
 * Which links are warned is session knowledge from the host (`linked.state`), never saved.
 */
import type { LinkStatus } from "@/lib/lso/hostSession";

/** Changed and unpublished files are not warned about: the copy shows exactly what was accepted. */
const WARNED: ReadonlySet<LinkStatus> = new Set(["missing", "ambiguous", "unreadable"]);

const warned = new Set<string>();
/** What the host last said about each link: for the Inspector to say in words. Session knowledge, never saved. */
const statuses = new Map<string, LinkStatus>();
export const linkStatusOf = (link: string): LinkStatus | undefined => statuses.get(link);
const listeners = new Set<() => void>();

export const linkWarns = (link: string) => warned.has(link);

export function setLinkStatus(link: string, status: LinkStatus) {
  const changed = statuses.get(link) !== status;
  statuses.set(link, status);
  if (WARNED.has(status) === warned.has(link)) {
    if (changed) listeners.forEach((listener) => listener());
    return;
  }
  if (WARNED.has(status)) warned.add(link);
  else warned.delete(link);
  listeners.forEach((listener) => listener());
}

export function forgetLinkStatuses() {
  statuses.clear();
  if (!warned.size) return;
  warned.clear();
  listeners.forEach((listener) => listener());
}

export function onLinkWarningsChanged(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** Shared by every warned material; 0 while a picture is taken. */
export const linkWarningUniforms = { uLinkWarning: { value: 1 } };

export function withoutLinkWarnings<T>(draw: () => T): T {
  const before = linkWarningUniforms.uLinkWarning.value;
  linkWarningUniforms.uLinkWarning.value = 0;
  try {
    return draw();
  } finally {
    linkWarningUniforms.uLinkWarning.value = before;
  }
}
