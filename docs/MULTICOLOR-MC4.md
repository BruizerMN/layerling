# Multicolor MC-4: ready for the 0.4.2 milestone

Branch `feature/mc-4-corrections`. Not integrated into `HundchenLayerling`.

## Corrections made after native verification
- The waiting body is drawn from a view of the merged mesh geometry, so picking no longer reorders its edges.
- Colour targets asked for before the document had a name take the first name; the editor names its document store after the
  opened file is in it (`tests/l1/multicolorAsync.l1.ts` fails if that effect moves back).
- Colours kept by object identity follow the font revisions, so late Japanese or Chinese letters recolour a group.

## Switch
Colouring behind the view is **on by default**. Diagnostic escape hatch, for one release only: storage key
`layerling.partColors.synchronous` = `1` (or `true`), read when the page loads. In a release app only the host can set page
storage, so the host must list the key among its portable preferences for the hatch to be usable there. No Settings control.
Where there is no `Worker` at all, colours are computed during the draw; a worker that fails is replaced by sliced work on
the page's thread.

**Remove after one release:** the key, its reading in `viewportShapeObjects.ts`, and the cases in `startup.test.ts`.

## Accepted by Bill (2026-12-13)
Plain group colour while colours are pending. Deterministic assignment (ties to the first part in tree order; a plain group
among the sources probed as one solid), subject to visual acceptance on his designs.

## Deferred (not for 0.4.2 or 0.5.0 unless raised)
- Progress indication or a designed waiting appearance.
- Colouring small or visible objects first, beyond the present priority.
- Draw-order determinism: a few faint pixels can differ from synchronous colouring (28 of 8.3 million on one design). No
  further work, by decision.
- A save made while colours are pending writes a thumbnail that shows plain group colours; the design itself is unaffected.
- A plain group with Multicolor off inside a cut Multicolor group can colour differently before and after its display merge.
- Paint strokes do not appear in Multicolor groups; export colours use a separate algorithm; triangles crossed by many face
  edges are left uncut.
- Cache budget tuning; macOS 15 and Intel qualification.
