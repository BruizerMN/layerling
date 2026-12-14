/**
 * "Go on in a moment", for work done on the page's own thread: one turn of the event loop between slices.
 *
 * A page in view uses a timer, which leaves room for input and drawing. A page not in view has neither to protect, and
 * WebKit lets its repeated timers come only about once a second, which would stretch a colouring of seconds into
 * many minutes. It takes a posted message instead, as the worker does: other events still get their turns, and the
 * system's own slowing of a background process applies as before.
 */
let channel: MessageChannel | null = null;
const waiting: (() => void)[] = [];

export function nextTurn(work: () => void) {
  if (typeof document === "undefined" || !document.hidden || typeof MessageChannel === "undefined") {
    setTimeout(work, 0);
    return;
  }
  if (!channel) {
    channel = new MessageChannel();
    channel.port1.onmessage = () => waiting.shift()?.();
  }
  waiting.push(work);
  channel.port2.postMessage(null);
}
