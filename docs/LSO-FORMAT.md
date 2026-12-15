# Linked objects in a `.hly` package (`linked-objects-1`)

Additive to format 2. Implementation: `apps/web/src/lib/lso/{publication,stored}.ts` and `lib/lylProject.ts`.
Shared reader fixtures: `tests/fixtures/lso/`. Numbers are **little-endian** IEEE 754.

## 1. When a document says it
`requiredFeatures` contains `"linked-objects-1"` exactly when a written state holds a linked object. A reader that
does not know a listed name refuses the whole file. Nothing else below is present without one, **except
`published/`** (section 6), which any document may carry.

## 2. project.json
| Field | Content |
|---|---|
| `ancestors` | optional, after `requiredFeatures`: earlier `revisionId`s, newest first, at most 256, as the host gave them |
| `linkedVersions` | `{ key: version }`, only the versions the written states use. Keys are opaque and local to the file |
| `links` | `{ linkKey: { documentId, relativePath?, absolutePath?, bookmark?, folder? } }`, only for the links written states use. Several links may carry one `documentId` (copies of a file), each with its own version and location |
| `linkUpdateMode` | `"automatic"` (default) or `"manual"` |

**Version record:** `documentId`, `revisionId`, `designContentHash`, `publishedContentHash`, `algorithm`, `ancestors`,
`bounds: { min:[x,y,z], max:[x,y,z] }`, `origin: [x,y,z]`, `dependencies: [{ documentId, designContentHash, publishedContentHash }]`,
`bodies: [{ name, firstVertex, vertexCount, color, geometry, appearance }]` (`geometry`, `appearance`: `"ok"` or
`"unavailable"`; ranges are contiguous from 0 and cover every vertex), `geometryAssetId`, `appearanceAssetId`.

A body may also carry `transparent: true` (present only when true): its document shows it see-through, and a reader
draws it so when showing the document's colours. It is part of `publishedContentHash` (the body's list gains the string
`"see-through"`), so bodies without it hash as before. A linked object inside a published document goes out as one body
per body of the version it shows, not as one.

**Object node:** `objectType: "linked-instance"`; `definition.kind: "linked"`, `linkKey` (a key of `links`, whose `documentId` equals the version's), `linkedVersion` (a key), `linkScale`
(> 0), and the ordinary placement, size, colour, lock and visibility fields. No `importedMesh`, no grouped parts.

## 3. Assets
Listed in `assets` like every other, content-addressed, checked by `byteLength` and `sha256`.

| Kind | Extension | Layout |
|---|---|---|
| `compiled-geometry` | `.lsogeo` | 8 bytes `LSOGEO1\n`; uint32 vertex count *n*; 4 zero bytes; *n*×3 float32 positions; *n*×3 float32 normals |
| `compiled-appearance` | `.lsocol` | 8 bytes `LSOCOL1\n`; uint32 *n*; 4 zero bytes; *n*×3 float32 **linear** RGB |

Unindexed triangles: *n* is a multiple of 3, three vertices a triangle, outward winding. All values finite. The
appearance has the same *n* as the geometry it is named with. Positions are millimetres (y up) **relative to the
version's `origin`**, which is in the linked document's own frame, in full precision: `p = stored + origin`.

So float32 precision depends on the size of the content, not on where it stands. Measured against double precision
(`tests/unit/lso/precision.test.ts`; a 6 m wall with 0.4 mm and 0.05 mm details): worst 0.0001 mm at the document's
origin, 10 m and 1 km away alike; 0.0004 mm for an instance turned, tipped, mirrored and scaled four times.

## 4. Placing an instance
With `min`, `max` = the version's `bounds`: `size = max − min` (each at least 0.01), `foot = (mid x, min y, mid z)`.
An instance has `width/height/depth = size × linkScale`. A published vertex `p` (stored position plus `origin`) appears at
```
local = (p − foot) × (width/sizeX, height/sizeY, depth/sizeZ)
world = T(x, elevation + height/2, z) · R(rotationX, rotation, rotationZ; XYZ) · S(mirror) · (local − (0, height/2, 0))
```
A version with no vertices is an empty linked document: draw a placeholder 10 mm on a side.
**Colour:** `multicolor` not `false` draws the appearance's colours; `false` draws the instance's `color`.

## 5. designContentHash
SHA-256 (hex) of `hundchen.design/1:<d1>:<d2>…:<rest>`, over the **current state** as written.
- `dN` = SHA-256 of the canonical JSON of the N-th root object's tree: `{definition, linked?, mesh, brep, edges, parts, history}`;
  `definition` without `linkedVersion` and `linkKey`; `linked` = `{design, published}` hashes of its version; `mesh` = the node's
  `importedMesh` record; `brep`, `edges` = its asset ids; `parts` = the grouped children's trees; `history` = edge
  treatment entries `{id, feature, frame, before}`.
- `rest` = canonical JSON of `{notes, visualGroups, workspace}`, the workspace without view preferences.
- Canonical JSON: object keys sorted by UTF-16 code unit, absent values omitted, numbers as ECMAScript writes them.

Only the web side computes it. A native reader compares nothing with it.

## 6. A document's own publication
Written by every Save (not by recovery snapshots), not listed in `assets`:
`published/manifest.json` = `{ schema: "hundchen.published/1", …version record without asset ids, geometrySha256,
appearanceSha256 }`, `published/geometry.bin`, `published/appearance.bin` (layouts of section 3).
It counts only when its `documentId` and `revisionId` equal project.json's and its `designContentHash` equals the
recomputed one. Missing, or past its time or size bound at Save: the document is saved without it, and documents
linking it keep what they accepted. A reader never carries `published/` into a file it writes.

**publishedContentHash:** SHA-256 of `hundchen.published/1:` + the SHA-256s, joined by `:`, of (a) every position
component (with `origin` added) × 10⁶ rounded, as float64 bytes; (b) normals × 10⁴ likewise; (c) colours × 4096 likewise; (d) the JSON
of `[firstVertex, vertexCount, color, geometry, appearance]` per body.
