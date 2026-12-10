# Multicolor MC-1: deterministic ownership and a content cache

Branch `feature/mc-1-ownership-cache`, based on `067197eb3` (v0.4.0). Not integrated.

## What is where

| File | Content |
|---|---|
| `lib/partColor/ownership.ts` | which source owns each triangle; reads only its arguments |
| `lib/partColor/sources.ts` | which surfaces the colours come from; the viewport passes its object builder in |
| `lib/partColor/contentKey.ts` | the canonical input of one colouring |
| `lib/partColor/arrayContents.ts` | exact identity for large numeric arrays |
| `lib/partColor/contentCache.ts` | the per-page cache: budget, pins, eviction |

Outside these: the lookup and one pin in `viewportShapeObjects.ts`, and one unpin in `disposeObject` (`ViewportOverlays.tsx`).

## Rules

- **Ties go to the first part in tree (list) order.** Ids play no part. `PART_COLOUR_ALGORITHM` is 2.
- **Colouring is display only.** It reads shapes and never writes the document, a transaction or the history.
- **A hit needs equal input.** Every field of the mesh and the parts is in the key except ids, names, locks and storage references. Large arrays appear by the serial of their exact content; a hash only narrows the comparison. No tolerance; `NaN` equals `NaN`; `-0` equals `0` (the cache only: no array is modified, and no geometry rule elsewhere changes).
- **Also in the key:** the geometry kernel being loaded, the built-in fonts being loaded, font letter revisions, the ruler unit, and for each plain group among the sources whether its merged display body is ready.
- **Arrays held by shapes are taken to be immutable**, as the per-object cache already takes them to be.
- Nothing is persisted. One cache per page, so per document window.

## Memory accounting

The 256 MB budget bounds **unpinned** entries (no mesh on screen uses them), counted as everything such an entry keeps alive: geometry attributes (shared ones included), picking index and tree, key text, source arrays; shared things once. The count errs high, because the document often holds the same arrays.

It is **not** the page's memory use. Not counted: pinned entries, GPU buffers, edge-line geometry, JavaScript object overhead, the per-object cache (which may keep a geometry the content cache has evicted), and the working memory of a computation.

On eviction only the attributes the entry owns are released on the graphics card; attributes shared with the merged mesh's geometry are set aside while the renderer is told. This is tested through the dispose event, not on a real renderer.

## Tests (`tests/unit/partColor/`)

- `ownershipOrder`: the tie rule; independence of generated ids; duplicate; save and reopen.
- `fidelity`: equivalent inputs reuse, mutated ones do not, every answer equals a fresh computation; negative controls for a faulty key. `PART_COLOR_RANDOM` sets the number of random groups.
- `cache`: exact array identity, budget, pins, eviction, shared buffers.
- `viewport`: reuse for copies, pin and unpin, no writes to the document, late-loading inputs.
- `signedZero`: the premise of the `-0` rule: with every zero of an input negated, the colouring is numerically the same.
- `corpus`: the harness over design files named in `PART_COLOR_CORPUS` (skipped otherwise).
- `exportAgreement`: diagnostic only; compares screen and export colours.

## Known limits

1. **A late display merge can change colours.** A plain group with Multicolor off inside a cut Multicolor group is probed as separate parts until its merged display body exists, and as one body after. This predates MC-1; the key keeps the two states apart.
2. Paint strokes still do not appear in Multicolor groups (unchanged).
3. Export colours are decided by a separate algorithm (unchanged).
4. Verified headlessly in Node only; WebKit, the real renderer and in-app timing are not yet verified.

## For the colour worker

`ownership.ts` takes a `THREE.BufferGeometry` per source. A worker transfer must carry its **groups** as well as positions: the picking tree builds one root per group, and that order reaches the order of cut triangles.
