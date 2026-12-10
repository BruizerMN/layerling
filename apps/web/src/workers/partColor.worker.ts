/** Works out Multicolor colours off the page's main thread. It reads the job it is sent and nothing else. */
import { buildMessage } from "@/lib/buildStamp";
import { colourWorkerHandler, type FromColourWorker, type ToColourWorker } from "@/lib/partColor/protocol";

const scope = self as unknown as { postMessage: (message: FromColourWorker, transfer?: ArrayBuffer[]) => void; onmessage: ((event: MessageEvent<ToColourWorker>) => void) | null };

/** A turn of the event loop without the delay a repeated timer would add. */
const channel = new MessageChannel();
const waiting: (() => void)[] = [];
channel.port1.onmessage = () => waiting.shift()?.();
const pause = () =>
  new Promise<void>((resolve) => {
    waiting.push(resolve);
    channel.port2.postMessage(null);
  });

const handle = colourWorkerHandler((message, transfer) => scope.postMessage(message, transfer ?? []), pause);
scope.onmessage = (event) => handle(event.data);
scope.postMessage(buildMessage());
