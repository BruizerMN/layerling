# The geometry kernel: manifold-3d is pinned to 3.3.2 (Build 0137)

**The application serves its own copies of the kernel.** The editor does not load `node_modules/manifold-3d`: it loads `apps/web/public/manifold.js` and `manifold.wasm` (`getManifoldRuntime`, `lib/editorMeshCore.ts`), vendored files that were **manifold-3d 3.5.0** from layerling 1.0.0 (2026-09-16) until Build 0137, although `package.json` moved to 3.5.5 on 2026-11-13 (the unit and e2e tests ran the package, the app ran 3.5.0). Build 0137 replaces both files with the 3.3.2 package's own, and `tests/e2e/kernelPin.e2e.ts` loads the kernel from these served files and holds them byte-identical to the pinned package. Whenever the pin changes, the package and both files change together.

**This is a deliberate dependency selection, not a temporary workaround to be removed during routine dependency maintenance.** `manifold-3d` is pinned to exactly `3.3.2` (no caret) in `package.json` and `package-lock.json`. A different version may be adopted only by passing the verification in "Requirements for any kernel upgrade" below and with Bill's decision. Governing principle (Bill): geometric fidelity takes precedence over successful completion of a modeling operation.

## What went wrong with 3.5.5
Reported on the SAUD Waiting Room "East Wall - Exterior": grouping the wall with a cube that does not touch it, or trimming it with Boolean holes, produced long, nearly horizontal triangular artifacts. Root cause (investigation `HundchenLayerling-macOS` `docs/EAST-EXTERIOR-FINDINGS.md`): **`Manifold.ofMesh`, the kernel's ingestion of a triangle mesh, changes meshes that contain long colinear sliver triangles.** The wall's computed body stores a 4.5 mm face as a fan of triangles hundreds of millimetres long; the kernel's input cleanup rewires that fan onto vertices 1.155 mm off the face. The result is a geometry change, not a rendering effect: the grouped wall lost 240 mm3 (0.44 %) and gained 2,153 mm2 (2.0 %), and an STL exported through the production path contained it. It is deterministic and independent of triangle order, orientation, translation and uniform scale. It affects every operation that feeds an already computed body back to the kernel (Group, trimming, hole cuts, Split, Intersection, Group Editing Done when a constituent is a computed group).

## The regression boundary: 3.4.0 | 3.4.1
Same mesh, same code, only the kernel varied:

| manifold-3d | ingestion of the wall body |
|---|---|
| 3.2.1, 3.3.2, 3.4.0 | exact (volume difference 0.00, area unchanged) |
| 3.4.1, 3.5.0, 3.5.1, 3.5.3, 3.5.4, 3.5.5 (latest) | volume -252 mm3 at tolerance 0, -240 mm3 at 1e-4; area +2,153 mm2 |

3.4.1's source differences from 3.4.0 touch ingestion only in log messages; its substantial change is **the revert of the "lazy collider"** introduced in 3.4.0 (together with "Fix normals", #1600). The attribution of the regression to that change is a hypothesis; the version bisection itself is measured. The app has served manifold-3d 3.5.0 since layerling 1.0.0 (2026-09-16) (see above), so the defect predates all Hundchen builds; 3.5.0 shows the same -252 mm3. Excerpts that reproduce it are in `tests/fixtures/kernel/`.

## Why 3.4.0 is also unsuitable
It ingests the wall exactly, but our production trim of that wall (the wall grouped with two Boolean holes that cut across it) fails with "Could not cut this imported mesh cleanly". Upstream itself reverted the lazy collider in 3.4.1 for "numerical issues in some cases". So the only releases that are faithful on ingestion and also complete the trim are 3.3.2 and earlier.

## Why 3.3.2
- It ingests, groups, trims and exports the East Exterior wall exactly (STL through the production path: surface difference 0.83 mm3 of 62,322, float32 serialization level; 3.5.5: 265 mm3).
- Whole-document census (SAUD, 179 bodies): worst drift 0.0057 % volume, 0.047 % area (the same effect as on 3.5.5 for the Platform bodies, inherent epsilon level). On Foshay, 3.3.2 alters two real bodies far less than 3.5.5 does (see the Foshay body below).
- Group Editing reconstruction sweep (44 groups, including rotated, mirrored, resized, hole, hidden, locked): no failures, symmetric differences within 8e-6 of 3.5.5. Repair Open Meshes scans, refusal analysis and the Round Roof / Tinkercad harnesses: identical output.
- Performance equal within about 10 % (ingestion 79 to 84 ms for the wall, 340 ms for 120k triangles; Split 11 % slower); peak memory within about 10 %.
- 12 % smaller WASM (476 KB against 543 KB), and no `new Function` in its glue code, so it is safe under a CSP without `unsafe-eval` (3.4.0 to 3.5.3 are not; fixed in 3.5.4). We set no CSP today.
- Nothing we use is newer: `tsc` against its types reports exactly one API difference (below). No Minkowski, ray casting, ExecutionContext or normals features are used.

## The `tolerance` option (resolved by removal)
Three call sites passed `tolerance: 0.0001` to `new runtime.Mesh({...})`: `editorBooleans.ts` (`meshDataToManifoldMesh`, the ingestion every Boolean and export-cut uses; present since layerling 1.0.0), `meshSilhouette.ts` (Sketch: imported model seen from above, Discussion #1366) and `textFill.ts` (letters drawn by crossing outlines, #916). Intent: a floor of 0.1 micron for the kernel's epsilon and for `merge()` (welding of vertices that float noise had moved apart). 3.3.2 has no such option: its types reject it and its runtime ignores it (measured: the kernel's `tolerance()` is identical with and without it; ingestion results and triangle counts identical). Removing it from the three sites therefore changes nothing at run time, avoids a cast whose only purpose is to silence the compiler about an option we know is ignored, and avoids a compatibility mechanism that would be dead code. The other Mesh constructions in the code (`lidTool`, `gridfinityGeometry`, `paintMesh`, `manifoldSplit`) never passed it. **A future upgrade must decide this option again** (see the checklist). 3.3.2's default epsilon (float epsilon times the scene scale, about 5e-5 mm for this model) applies.

## Known tradeoffs of the pin (all measured; dispositions of the nine tests that differ)
Repository suites on 3.3.2 against 3.5.5 (baseline fails identically on both: 6 unit tests about docs, i18n and shapes catalogue): 9 tests differ, in three groups.
1. **Tests that pinned a newer kernel's quirk (older behaviour preferable; assertion rewritten to the intended modeling behaviour):**
   - `modelSplit` "drops the flat skin a cut lying on a face leaves behind": 3.5.x leaves the skin of a cut on a face as a second component, 3.3.2 makes none (better). The post-condition (the half is the tower alone after `dropSplitSlivers`) is kept.
   - `modelSplit` "cuts a lid at its plate without leaving the plate's brim (#1263)": the test asserted that a plain split gives a 200 mm brim (the bug); 3.3.2 gives the correct 195.6. The editor's own brim-free split assertions are unchanged.
   - `groupPartColorCoplanar` "draws the edge lines of the uncut mesh": its premise (the kernel triangulates the joint top across the part boundary so a cut is needed) does not occur on 3.3.2 in 0 of 400 random placements, which is better (no cut triangles). The cutting code is still covered by a new synthetic seam test (two big triangles across two parts, kernel independent).
2. **Triangulation-dependent tests (geometry verified equivalent: volume, area, bounds identical; assertion moved from an exact triangle count to the geometry plus a band):**
   - `gridfinityGeometry` x2 (labelled bins): area and bounds equal to 3 decimals, volume within 5e-4 mm3 of 103,355; triangle counts differ by 2 to 66 (under 3 %). Count kept as a 3 % band, volume to two decimals.
   - `lidHingeStyles`: lid volume equal to 1e-4; triangles 1,204 against 1,196 (0.7 %), up to 3 % on another case; a 4 % band.
3. **Genuine differences in Split and Stretch (accepted pending Bill, see below):**
   - **Stretch seam slivers (cone):** after stretching a cone 20 mm the pinned kernel leaves 38 triangles thinner than 0.01 mm (3.5.5: 14; 10 mm: 50 against 14; 40 mm: 30 against 22). Cylinder, box: none on either; sphere: the same on both. The stretched solid is identical (volumes agree to 1e-5). Effect: the viewer draws a few more thin lines on the cone's far seam; slicers ignore sub-0.01 mm triangles; the next kernel pass (3.3.2) does not damage them. Reproducible, deterministic. The test allows the measured level for the cone (56) and stays strict for the cylinder (16).
   - **Dovetail Split, box stood on its edge (second component):** one half comes out as two shells, the dovetail tongue (1,081 mm3, x 27 to 31) touching the half at the cut face (minimum gap 0), exactly the same geometry as 3.5.5 (union volume 14,580.20 on both; 3.5.5 produces the same two shells at 45 degrees and welds them at 315). Not a floating piece. In an STL it is two touching shells with a coincident internal face pair, which slicers unite. The test now asserts the real requirement: every piece touches the rest, the welded union is one solid, and the volumes add up.
   - **Dovetail Split, tilted plane (0.0016 mm3 interference):** halves slid along the tongue overlap by up to 1.6e-3 mm3 (3.5.5: up to 7e-4; together on both: 5e-4): float32 rounding of the slanted faces (a skin under a micron over a 60 mm face), below one slicer voxel (about 0.01 mm3) and far below the play. The floor is raised to 1e-2 mm3, still three orders under real interference (the pull-apart test requires over 1 mm3).
   Nothing in the third group changes dimensions, hierarchy or fabrication geometry beyond the above.

## Foshay body: where the problem came from (investigation of Build 0137)
See `docs/BUILD-0137.md` in the native repository for the identification (name, ID, hierarchy, dimensions, structure, pinched geometry, stored versus ingested, comparison with the original files). Summary: a 5,804-triangle assembly body whose stored mesh already has three non-manifold edges (each shared by four triangles); 3.5.5 turns it into 18,140 mm3 from 8,397 (+116 %), 3.3.2 alters it by +1.4 % (117 mm3), the same order as rebuilding it from its constituents (+1.4 % on 3.3.2, +0.75 % on 3.5.5). Non-manifold input has no single right answer; the deferred fidelity guard exists for it.

## Requirements for any kernel upgrade
An upgrade replaces this file's decision and needs Bill's approval. It must pass, on the candidate version, all of:
0. The served files `apps/web/public/manifold.js` and `manifold.wasm` replaced by the candidate package's own (they are what the app runs).
1. `tests/e2e/kernelPin.e2e.ts` (ingestion fidelity of the ledge strip, group with a disjoint solid, trim with intersecting holes, STL through the production export path, the Foshay body limits) and its pin test updated deliberately.
2. The complete unit and e2e suites, with the nine differences above re-examined individually (do not mark or relax a geometry assertion to pass).
3. The harnesses in `docs/EAST-EXTERIOR-INVESTIGATION-HARNESS/` of the native repository: whole-document ingestion census (SAUD, Foshay), the Group Editing no-op Done sweep, Repair Open Meshes scans, Round Roof / Tinkercad harnesses, trim and STL comparison; and the real fixtures (the East Exterior wall ingestion, the Foshay body).
4. Representative Split operations (plain, dovetail, tilted plane, stretch) and Multicolor groups, with volumes, components and slivers compared to this baseline.
5. A performance and memory comparison (ingestion of 36k and 120k triangles, group, trim, split, batch union).
6. A review of the release notes between the two versions for ingestion, Boolean, normals, WASM and CSP changes, and a decision on the Mesh `tolerance` option (supported by the candidate or not).
7. A check whether upstream has fixed the ingestion regression (3.4.1 and later), and whether the candidate behaves on the fixtures; record the result here.
Any dependency maintenance tool (Dependabot, `npm update`, `npm audit fix --force`) must leave `manifold-3d` alone; the exact pin without a caret is the guard. Upstream Layerling Reconciliation must keep the pin.

## Lock file side effects of 3.3.2
manifold-3d 3.3.2 declares its manifoldCAD tooling as dependencies, so the lock file also gains `core-js`, `esbuild-plugin-text-replace` and `ts-replace-all`, loses `@nodable/entities`, `anynum` and `fast-xml-builder`, and moves `esbuild-wasm` from 0.27.7 to 0.25.12. Nothing in the application imports them (the editor loads `manifold.js` and `manifold.wasm` only). npm prints an install-scripts notice for `core-js` (a postinstall banner script, not run by our build).

## Deferred, approved for future design (NOT part of Build 0137)
- **Ingestion fidelity guard.** Principle: geometric fidelity takes precedence over successful completion of a modeling operation; prefer refusing, with a meaningful explanation, to silently substituting a non-merging group or changing the requested semantics. Aggregate volume and area cannot establish fidelity (localized deformation can leave them nearly unchanged); consider localized displacement, tolerances, performance cost and reuse of validation results for unchanged meshes. Important even on 3.3.2, which still alters the pinched Foshay body by about 1.4 %. Also avoid refusing valid operations.
- **Disjoint-operand optimization.** Avoid kernel processing when operands are provably disjoint, accounting for transformations, materials, hole semantics, disconnected components, touching faces and downstream operations; concatenation is not assumed risk free.
- **Upstream Manifold report.** Deferred; no architectural geometry is to be shared publicly. A small synthetic reproduction with the same sliver characteristics is preferred; the ledge strip fixture is derived from a model and is not for publication.
