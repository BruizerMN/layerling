# Multicolor MC-3: hardening of the colour worker

Branch `feature/mc-3-hardening`, from the MC-2 state (`251695ab3`), with `HundchenLayerling` at `aeff4a5b9` (Build 0177) merged forward. Not integrated into it. The development switch is still off. No waiting appearance is part of this.

## Failure and liveness (replaces the "Failure" paragraph of `MULTICOLOR-MC2.md`)

| Case | What happens |
|---|---|
| No worker can be created, or it is of another build | the fallback for the session; no job charged |
| The worker errors, or stays silent, **before its first message** (its file or a part of it did not load) | the same: the fallback for the session; the job in hand goes back untouched |
| The worker stops or goes silent **after it has started** | the job is charged and tried once more; the worker is replaced; after three such, the fallback |
| A job's own computation throws | tried once more, then that input is unavailable for the session |
| The fallback is slow | nothing: it has **no time limit** |

**Silence, not duration.** A working worker posts `progress` about once a second, at a slice boundary. Sixty seconds without any message ends it. The allowance is counted as six separate looks of ten seconds, so a page that was suspended or slowed counts one late look, receives what the worker said meanwhile, and does not hold the lost time against the job. A worker that went on reporting without ever finishing would not be ended; the computation is a finite loop.

## Turns on the page's own thread (`lib/partColor/turns.ts`)

The fallback's slices, job preparation and the queue's own steps wait one turn of the event loop. A page **in view** uses a zero-delay timer, as before. A page **not in view** posts itself a message: WebKit lets a hidden page's repeated timers come only about once a second, which stalled the fallback altogether. Slice lengths are the same either way, other events get their turns between slices, and the system's slowing of a background process still applies.

## Idle worker

A worker with nothing to do for 60 s is ended; the next job starts another. Cached results are not affected.

## Diagnostics

`window.layerlingPartColorDiagnostics()` returns counts only: whether the switch is on; the queue (runner kind, jobs, failures, crashes, why a runner was last replaced, workers started, idle stops); the content cache. It changes nothing.

## Small jobs are not coloured synchronously

All uncached work goes to the queue. A synchronous shortcut would need an estimate of a job's cost before computing it, and without a per-draw budget its total grows with the number of small groups. If a waiting appearance shows flicker, ordering smaller jobs first within each priority is the thing to consider.

## Tests

`tests/unit/partColor/scheduler.test.ts`: load failure after creation (with a negative control: treated as an ordinary crash it costs an object its colours), a silent worker, a slow worker that keeps reporting, a suspended page, the fallback without a limit, turns on a visible and a hidden page, cancellation of the hidden-page fallback, the idle stop.

## With Build 0177

The merge had no conflicts and changed none of the colouring sources. Undo and Redo select the same objects with colours pending as with the switch off, and colours arriving write neither selection nor history (`tests/l1/multicolorAsync.l1.ts`). The editor names its document store to the colouring (`setPartColorDocumentStore`), so a result is not delivered across a document replacement.

## Verified outside the application

Offscreen WebKit on macOS 26 and headless Chrome, with a production export: the worker and its chunks load, its results equal synchronous colouring bit for bit, a missing worker file ends in the fallback with nothing lost, and the fallback finishes in a hidden page.

## Not verified

The application itself: visible, covered and background windows, sleep, the oldest supported macOS, and whether ending the worker returns its memory to the system.

## Acceptance

**MC-3 step 2 received engineering acceptance on 2026-12-11**, including the merge of Build 0177 and the risk-proportionate verification of the merged tree (verified at `29abb354e`; later commits are notes only). Accepted with it:

- turns by posted message on a page that is not in view;
- no synchronous colouring of small jobs;
- the stated limit of the watchdog.

This is engineering acceptance only, not acceptance of the native application or of a production release. Still outstanding:

- the six long-standing unit failures;
- verification in the native application, including memory behaviour;
- the waiting appearance and the visual evaluation;
- the cut limits on heavily crossed triangles.

Integration into `HundchenLayerling` is not authorized, and the development switch stays off.
