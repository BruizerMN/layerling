# L1 tests: authoritative document state

Run: `npm run test:l1` (about two and a half minutes). Separate from the unit and e2e suites.

## What runs
The editor mounted **as the native app runs it**: the real `NativeDocumentShell`, `LayerlingEditor`, viewport, web Inspector,
host bridge and protocol, in jsdom, over a stand-in host (`harness.ts`). No production code is changed or probed.

| File | Contents |
|---|---|
| `setup.ts` | Controlled rendering: holds React's render and effect-flush tasks so a test can order them. Replaces only three.js's WebGL renderer (`fakeGl.ts`) |
| `harness.ts` | The stand-in host. The document is observed through Save (`document.save`), as the app writes it |
| `model.ts`, `actions.ts` | The reference model (no production code) and the same operations performed through the host |
| `reproductions.l1.ts` | D1 to D4, each with a control |
| `invariants.l1.ts` | History, revisions, rendering, coherent packages, async, gestures and live runs |
| `coverage.l1.ts` | Group Editing, Visual Groups, notes, sketch history, Save and reopen, information kept outside the scene |
| `random.l1.ts` | 24 seeded sequences, settled (must match the model) and interleaved |
| `ratchet.l1.ts`, `census.ts` | Static inventories: mirror effects, writes built from rendered state, and EVERY whole-scene writer (no new caller of `commitShapes`, `setShapes` or a direct shapes write) |
| `violations.json` | **The ledger** |

## The ledger
It lists what is wrong today. A listed test passes only if the fault is reproduced exactly as recorded.
- Behaviour became correct: the test fails with **UNEXPECTED PASS**. Remove the entry.
- Fails differently: **UNEXPECTED RESULT**. Understand why before touching the ledger.
- Static lists: anything new fails; anything gone fails until removed.

The lists only shrink. Never add an entry to make a change pass. A recorded random divergence is a digest of the outcome; after an
intended change, `L1_RECORD=1 npm run test:l1 -- random -t interleaved` prints the current ones. Review them; do not paste blindly.

## Limits
- jsdom, not WebKit: no layout, no WebGL, no real pointer. Real-window checks stay with the native self-tests.
- React's scheduler is driven by the test, so an order shown here is possible, not necessarily frequent.
- Operations needing geometry workers (Hollow, offset, edge tools, imports) are not covered.
