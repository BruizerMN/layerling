# Kernel regression fixtures (Build 0137)

Small excerpts used by `tests/e2e/kernelPin.e2e.ts`. They are not projects and are not for publication (they come from private architectural models).

- `ledge-strip.json.gz`: a 2.6 x 4.8 x 485 mm strip (1,486 triangles, 5,273 mm3) of the long ledge of the SAUD Waiting Room "East Wall - Exterior", cut from the wall's computed body with a box using manifold-3d 3.3.2 and stored as a world-space float32 triangle soup. It keeps the wall's triangle characteristics (long colinear sliver fans). manifold-3d 3.4.1 to 3.5.5 lose exactly 252.18 mm3 (4.8 %) of it on ingestion; 3.3.2 and 3.4.0 lose none.
- `foshay-pinched-body.json.gz`: one 125 x 28 x 30 mm assembly body (5,804 triangles) of the Foshay Pedestal project, stored exactly as saved (path 86 of the combined project), with its placement. Closed, with three non-manifold edges (four triangles each). Under 3.5.5 its ingestion gives +116 % volume; under 3.3.2 +1.4 %.
Regenerate nothing: the point is that they are fixed inputs. Provenance and the investigation are in the native repository's `docs/EAST-EXTERIOR-FINDINGS.md`, `docs/EAST-EXTERIOR-KERNEL-EVALUATION.md` and `docs/BUILD-0137.md`.
