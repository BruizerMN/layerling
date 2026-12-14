# Multicolor MC-2: deterministic nested groups and a colour worker

Branch `feature/mc-2-colour-worker`, from the accepted MC-1 state (`e4ac9c500`, branch `feature/mc-1-ownership-cache`). Not integrated. See `MULTICOLOR-MC1.md` for ownership rules and the content cache.

## D3: a plain group among the colour sources

It is always probed as the **union of its parts** (the solid the group is), operands in list order, whatever the view has ready and whatever is locked inside. A group showing its parts' colours is not united. Where the union cannot be made, its separate parts are used. Before the geometry kernel has loaded, a cut group with a source that needs it is not coloured and nothing is cached; its signature changes when the kernel arrives. `PART_COLOUR_ALGORITHM` is 3.

## The worker (development switch, OFF)

Switch: `localStorage["layerling.dev.asyncPartColors"] = "1"` before the page loads, or `configureAsyncPartColors` in tests.

| File | Content |
|---|---|
| `lib/partColor/job.ts` | one colouring as plain copies, and the computation over them |
| `lib/partColor/protocol.ts`, `workers/partColor.worker.ts` | messages; slices of about 10 ms so a cancellation is seen |
| `lib/partColor/runners.ts` | the worker; the fallback in slices on the main thread (target 8 ms) |
| `lib/partColor/scheduler.ts` | the queue |

**Only the view's own objects wait.** Colour sources, exports and tests are computed synchronously as before. A waiting cut group is drawn in its group colour (a development stand-in, not a designed appearance); a waiting plain group keeps its separate parts.

**Publication is by pull.** A result is cached under the key of its own input and delivered only to a target that still waits, belongs to the same document and has that input now. The view then redraws and asks by its present content.

**Queue.** One job at a time. Priority: selected, then in view, then the rest; asked when a job is chosen. Equal content is one job. Disposing a body withdraws its request; a job with no one waiting is dropped or cancelled. Waiting jobs hold no buffers.

**Failure.** Revised in MC-3: see `MULTICOLOR-MC3.md`.

**Transfers** are copies made for the job. No array of the document or the renderer is ever transferred.

## The host of the view and its document

`setPartColorDocumentStore(store)` lets a result be refused across a document replacement. The editor calls it with its document store (added after this package, once reviewed). Publication also requires the same live object and the same input.

## Known limits

1. **The cut limits** (`PART_COLOR_LINE_LIMIT` 72, `PART_COLOR_CELL_LIMIT` 96) leave a triangle uncut, in one colour, when many face edges cross it. Older than this work; unchanged.
2. A slice is a target: one step (a source's preparation, a picking tree, 64 triangles) can take tens of milliseconds.
3. Preparing a job (building source objects, copying arrays) is main-thread work. A bundle among the sources that holds a cut Multicolor group colours that one synchronously during preparation.
4. The "editing context" priority is the selection.
5. No refusal of very large jobs by estimated memory.
6. Verified in Node and headless Chrome (software WebGL). Not in WebKit or the application.

## Acceptance

**MC-2 was accepted as final on 2026-12-11.** The acceptance covers two things together:

- the MC-2 checkpoint, `251695ab3` (`feature/mc-2-colour-worker`), which stays where it is;
- the document-replacement safeguard added afterwards, `07c01ffbe` (on `feature/mc-3-hardening`): the editor names its document store to the colouring. It was independently reviewed before it was committed.

The checkpoint alone does not contain the safeguard. This is not acceptance of the native application or of a production release.

## Tests

`tests/unit/partColor/`: `nestedPlainGroup` and `kernelWait` (D3, with `oracle.ts`, an independent judge), `worker` (the worker route bit for bit across a real transfer boundary), `scheduler`, `asyncView` (interleavings through the viewport). `tests/l1/multicolorAsync.l1.ts` (the document and the Inspector with colours on the way). `tests/browser/partColor/run.mjs` (headless Chrome; the first command measures a design, the second only checks the worker of a built export):

```
node tests/browser/partColor/run.mjs --design=<file.lyl>
node tests/browser/partColor/run.mjs --export=apps/web/.next-export --chunk=/_next/static/chunks/<colour worker chunk>.js
```
