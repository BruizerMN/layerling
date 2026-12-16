# Native host interface (protocol v1)

A narrow, versioned channel between the editor and a native macOS host (HundchenLayerling for macOS) that embeds it in a WKWebView.
It is **inactive in every ordinary browser**. Step 3 only establishes the handshake and a ping; documents, saving and recovery stay with the editor.

## Activation (all must hold)

1. `location.protocol === "layerling:"` (the host's own scheme; http, https and file never qualify).
2. `window.webkit.messageHandlers.layerlingHost.postMessage` exists (injected by WKWebView for the host).
3. `window.__layerlingHostBootstrap` was injected by the host at document start and parses as a valid capability.

A URL parameter never activates it. Nothing is defined on `window` until the handshake succeeds.

## Bootstrap capability (host -> page, at document start)

`{ "host": {"name","version"}, "protocol": {"min","max"}, "session": "<random, >= 8 chars>" }`

## Messages

Editor -> host, via `layerlingHost.postMessage(request)` (a Promise resolves with the reply):

| type    | purpose                                  | reply        |
|---------|------------------------------------------|--------------|
| `hello` | offer editor identity and protocol range | `hello.ok`   |
| `ready` | editor finished starting                 | `ready.ok`   |
| `ping`  | liveness check                           | `ping.ok`    |
| `pong`  | answer to a host `ping` event            | `pong.ok`    |

Every request: `{ id, session, protocol, type, payload }`. Every reply: `{ id, ok:true, type, payload }` or `{ id, ok:false, error:{ code, message, supported? } }`.
`hello` carries the editor name/version/build and its `{min,max}` range; the host answers with the chosen protocol (the highest common version) or `unsupported-protocol` with its own range.

Host -> editor, via `window.layerlingHostBridge.receive(event)` (installed only after `hello.ok`): `{ session, protocol, id, type:"ping", payload }`; `receive` returns `{ok:true}` or `{ok:false, code, message}`.

## Errors

Host: `unsupported-protocol`, `protocol-mismatch`, `bad-session`, `bad-request`, `not-ready`, `internal` (unknown codes from newer hosts read as `internal`).
Editor-side failures: `bad-bootstrap`, `timeout`, `transport-error`, `malformed-reply`, `protocol-out-of-range`.
On any failure the editor stays a normal editor; no receiver is installed.

## Logging

`[layerling-host]` via `console.debug` / `console.warn`: handshake steps, versions, and each failure with its code.

## Fixtures

`fixtures/v1/*.json` are shared with the native repo; both sides test against them. Changing a message means a new protocol version and new fixtures.

## Protocol v2: native documents

Protocol 2 makes the editor a document view for a native host (HundchenLayerling for macOS). **Every editor window is one native document**; there is no browser library in a host window. Versions are negotiated as before (highest common); a v1-only host and a v2 editor settle on 1 and simply never use documents.

**Activation.** Served from `layerling:` the route (`app/page.tsx`) renders `components/NativeDocumentShell.tsx` instead of the browser start page. Documents need ALL of: the v1 activation conditions, negotiated protocol >= 2, `hello.ok.capabilities` containing `document.open` (the editor offers it in `hello.payload.capabilities`; the host grants it only if it can serve documents). If the handshake fails or documents are not granted the window shows an explanation, never a dashboard.

**Identity.** `documentId` (host-assigned, one per document window, never reused) is distinct from the `session` (one per page load) and from the project id stored inside a `.lyl` (document metadata, reported back in `document.opened.projectId`). The editor runs under a transient runtime project id (`native-doc:<documentId>`) that is never persisted.

| Direction | Type | Payload | Reply |
|---|---|---|---|
| editor -> host | `document.request` | `{}` | `document.request.ok {document}`: `{kind:"new", documentId, displayName}` or `{kind:"file", documentId, fileName, byteLength, modifiedAt, url}` |
| editor -> host | `document.progress` | `{documentId, phase: transfer\|unpack\|build, loaded?, total?}` | `document.progress.ok` |
| editor -> host | `document.opened` | `{documentId, projectId, projectName, stats, timings, meshRelief:{bodies}, repack:false, omitted?, fileIdentity}` | `document.opened.ok` |
| editor -> host | `document.failed` | `{documentId, code, message}` (`transfer-failed`, `invalid-package`, `unsupported-version`, `out-of-memory`, `cancelled`, `internal`) | `document.failed.ok` |
| host -> editor | event `document.cancel` | `{documentId}` | `{ok}` |

New errors: `unsupported-capability`, `no-such-document`, `document-changed`. The editor pulls its document after `ready` (no push race for files opened at launch); a reload of the page (host-side recovery) simply asks again.

**Transfer.** For a file document the editor `fetch`es `url` (only `layerling://app/__host__/doc/<token>`, an unguessable per-document token; any other URL is refused), checks status 200, `Content-Length` equals `byteLength`, and reads into one preallocated array (`lib/host/documentTransfer.ts`). Truncation, growth or change of the file fail the open.

**Opening.** `lib/host/nativeDocumentLoader.ts`: the existing `importLylProject`, then the existing `relieveOverFineCadMeshes` (reported as `meshRelief.bodies`), then the editor is handed the in-memory scene. Nothing is written to IndexedDB, the project list or thumbnails; per-document camera/saved views/framing squares/tape live in memory for transient ids (`lib/host/transientProject.ts`); the automatic "Earlier versions" snapshots and the .lyl export are off for native documents (`LayerlingEditor nativeDocument` prop).

Fixtures: `fixtures/v2/` (together with `fixtures/v1/`, unchanged).

## Protocol v3: saving

Capability `document.save` (offered in `hello` next to `document.open`; granted only with protocol >= 3). v1/v2 are unchanged.

| Direction | Message | Payload |
|---|---|---|
| editor -> host | `document.changed` | `{documentId, revision, dirty}`: the persistent content changed or the dirty flag flipped (coalesced per tick) |
| host -> editor | event `document.save` | `{documentId, saveId, uploadToken, fileName, reason, fileIdentity}` |
| editor -> host | `document.save.progress` | `{documentId, saveId, phase: wait|snapshot|serialize|compress|upload, loaded?, total?}` |
| editor -> host | POST `layerling://app/__host__/save/<uploadToken>?offset=N` | raw bytes, 8 MiB sequential chunks; `200 {"next": N+len}`; wrong offset `409` |
| editor -> host | `document.save.commit` | `{documentId, saveId, revision, signature, byteLength, sha256, stats, timings, thumbnail}`; the host answers `save-rejected` when byte count, SHA-256 or ZIP structure do not verify |
| editor -> host | `document.save.failed` | `{documentId, saveId, code, message}` (`serialize-failed`, `too-large`, `out-of-memory`, `cancelled`, `interaction-timeout`, `upload-failed`, `internal`) |
| host -> editor | events `document.save.cancel`, `document.saved {revision, signature, fileName}`, `document.renamed {fileName}`, `document.externalChange` | |

The editor packages **its current state only** (one history entry, ZIP level 1, the document's own project id, camera/saved views/rulers/tape passed explicitly, a best-effort `thumbnail.png`) with the unchanged `exportLylProject`, from an immutable snapshot taken in one synchronous block; edits made while it packages stay unsaved. The dirty flag is `signature != savedSignature`, where the signature is built from the current history entry's existing fingerprint plus attachments, document settings (not preferences, see `documentRevision.ts`), saved views, rulers and tape: undoing back to the saved content is clean again; camera moves and selection never count. The native file name is authoritative (`document.renamed`); the editor's project-name field is read-only without a rename callback.

**File identity (`.hly` format 2).** The host owns it. `fileIdentity` is `{documentId, revisionId}`, both lowercase UUID strings (its `documentId` is the persistent one in the file, not the message's per-window `documentId`). `document.save` must carry it unless `reason` is `export-layerling` (otherwise the event is refused with `bad-request`); the page writes exactly those values into `project.json`. `fileIdentity` may also carry `ancestors` (earlier revisions, newest first) and, for a document made independent of another (Make Independent: the host gives the copy a new `documentId` at its next save), `identityOrigin: {documentId, name?}` (the identity it had; `name` for display only, at most 200 characters). Both are written as given and never read for anything else; no content hash depends on them. `document.opened` reports the file's own `fileIdentity`, or `null` (new document, format 1, `.lyl` import). Opening changes nothing.

Fixtures: `fixtures/v3/`.

## Capability `linkedObjects.v1`: Linked Smart Objects (additive, needs `ui.v1`)

The host reads, finds and watches linked files and owns every dialog. The page validates what it is sent, changes the document, and judges locks and
dependency circles at the moment of the write. `documentId` is always this window's; a linked file's identity is `sourceDocumentId`; `link` is the
document's link key. Fixtures: `fixtures/linked/`.

| Direction | Message | Payload (besides `documentId`) |
|---|---|---|
| host -> editor | `linked.open` | `requestId`, `file` (descriptor as in `designInsert.insert`); `compile?`: `budgetMs?` (1,000 to 600,000; default 180,000, a ceiling; Save keeps 30,000). Asks that a file with no publication of its current design be compiled, read only and never written (brief 5.5), instead of answering `unavailable` |
| editor -> host | `linked.progress` | `requestId`, `done`, `total` (bodies), now and then while a `compile` is under way. It is called off by `linked.release` for that `requestId`, which then gets no `linked.opened` |
| editor -> host | `linked.opened` | `requestId`, `status`: `ok`, `unavailable` (no usable publication) or `unreadable`; `compiled?` (true when it was worked out for this request); `reason?` (`timeout`, `too-large`, `failed`, `unreadable`) with `unavailable` after a `compile`; `source`: `sourceDocumentId`, `revisionId`, and when ok `ancestors`, `publishedContentHash`, `designContentHash`, `incompleteBodies` |
| host -> editor | `linked.release` | `requestId` of the open. The page holds at most 16 opened files and drops them all when the document is replaced |
| host -> editor | `linked.apply` | `requestId`, `operation`, `opened` (the open's `requestId`; not for `locate`, `repairHint`), `confirmed?`, `onConflict?`: `keep-current` or `use-new-for-all` |
| host -> editor | `linked.setUpdateMode` | `requestId`, `mode`. Modifies the document; no Undo step |
| editor -> host | `linked.result` | `requestId`, `outcome`: `applied`, `unchanged`, `refused`; `link?`, `ids?`, `reason?`, `protected?`, `current?`, `instances?` |
| editor -> host | `linked.needed` | `updateMode`, `links`: `link`, `sourceDocumentId`, `revisionId`, `ancestors`, `publishedContentHash`, `designContentHash`, `instances`, `protected` (count), `hint`. Sent whenever it changes |
| host -> editor | `linked.state` | `link`, `status`: `available`, `missing`, `ambiguous`, `divergent`, `unreadable`, `unavailable` |

### Inspector rows of a linked object

A linked object's Inspector (the object's rows, as for any object) is all of these and nothing that shapes it: no taper, twist, slope, narrow, wrap,
texture or Solid/Hole rows (the size rows stay: a typed measure scales the whole object evenly). Read-only `note` rows, in the General section:

| Row id | Says | Tone |
|---|---|---|
| `linked.geometry`, `linked.colours` | the source published without (part of) its geometry or colours | `warning` |
| `linked.source` | the source file could not be verified | `warning` |
| `linked.sourceName` | the source file's name (from its location hint), or that its place is not known | |
| `linked.state` | what `linked.state` last said about the link; absent until the host has said something | `warning` for `missing`, `ambiguous`, `unreadable` |
| `linked.updateMode` | Automatic or Manual | |
| `linked.scale` | the scale, and that a size change here scales the whole object evenly | |

### Package Project

One saved document at a time, handed over as a file; the open document is not read or touched. Sizes are bounded (512 MB a file; 1,000 linked
versions and 10,000 dependencies a document). Every refusal carries a `reason` for that file.

| Direction | Message | Payload (besides `documentId`) |
|---|---|---|
| host -> editor | `linked.packageRead` | `requestId`, `file` |
| editor -> host | `linked.packageReferences` | `requestId`, `status`: `ok` or `refused`; `reason?`; `sourceDocumentId`, `revisionId`, `references`: `key`, `sourceDocumentId`, `revisionId`, `designContentHash`, `publishedContentHash`, `algorithm`, `completeness`, `dependencies`, `links` |
| host -> editor | `linked.packageCopy` | `requestId`, `file`, `plan`, `saveId`, `uploadToken`. `plan`: `newDocumentId`, `newRevisionId`, `references` (by `key`: `newDocumentId`, `newRevisionId`, `relativePath` inside the package, `dependencies?`), `links?` (by LINK key, the same fields: the packaged document of that one link, overriding its version's `references` entry; needed when two files hold the very same saved version, such as a Finder duplicate that has not been edited, whose links are listed under one `key`), `dependencies?` (`sourceDocumentId`, both hashes, `newDocumentId`; one dependency may be listed several times with different `newDocumentId`s when it is several packaged documents, and a target's own `dependencies` say what it is for that target alone). Example: `fixtures/linked/packageCopy.links.event.json` |
| host -> editor | `linked.extract` | Convert to Linked Smart Object, step 1. `requestId`, `groupId`, `uploadToken`, `fileIdentity` (`documentId`, `revisionId`: the NEW document's own, made by the host), `fileName?`, `destination?`: `absolutePath?` (where the host will write it), `linkHints?`: by link key, for the links INSIDE the group, hints written for the new file's place (relative paths rebased by the host, same physical files). The page works the group out into a document (the same group with its pose taken off, its publication, the notes pinned inside it, the parent's units, plates and snapping), uploads it like a save, and answers `linked.extracted`. It changes nothing of the open document |
| host -> editor | `linked.extractCancel` | `requestId` of an extraction. One still going stops at its next step and sends NO answer; one that has already answered `ok` is withdrawn, so a later `convert` naming it is refused `stale`. Unknown requests are ignored |
| editor -> host | `linked.extracted` | `requestId`, then `status: "ok"`: `byteLength`, `sha256` (of the uploaded bytes), `newDocumentId` (the new document's; `documentId` is this window's, as always), `revisionId`, `publishedContentHash`, `bodies`, `name`, `links` (`link`, `sourceDocumentId` of each link inside), `notesTransferred`; or `status: "refused"`: `reason` (`busy`, `gone`, `ineligible` with `problem`, `unpublishable`, `incomplete`, `too-large`, `changed`, `identity`, `overwrites`, `circle`, `failed`), `text?`. A refusal means nothing was uploaded: the page rehearses the replacement before it writes the file. Progress while the publication compiles (limit 180 s) is `linked.progress` with the same `requestId` |
| editor -> host | `linked.convertRequested` | `groupId`, `name`, `links` (the keys of the links INSIDE the group, usually none: the ones `linkHints` is wanted for): the person chose "Convert to Linked Smart Object…" in the Inspector. The host runs the Save panel and starts the conversion with `linked.extract` |
| host -> editor | `linked.packageCancel` | `requestId` of a `packageRead` or `packageCopy` still going. The page stops at its next step (after the read, after packing, between upload chunks; one unzip or zip already under way runs to its end) and sends no answer. Unknown or finished requests are ignored. Example: `fixtures/linked/packageCancel.event.json` |
| editor -> host | `linked.packageCopied` | the copy is first uploaded to `/__host__/save/<uploadToken>` as a save's package is; then `requestId`, `saveId`, `status`, `byteLength`, `sha256`, or `refused` and `reason` |

Objects Sidebar rows (`objects.tree`, `objects.patch`): a row for a linked instance has `kind: "linked"` and `linked: {link}`, the key used in `linked.needed`; nothing else of the link is carried. It is optional, so older hosts ignore it. A change of the link on an existing row arrives as a patch. Example: `fixtures/linked/objects.tree.linked.request.json`.

Operations: `convert {groupId, extract, hint?}` (below); `insert {name, existingLink?, hint?}`; `relink {link, ids?, existingLink?, hint?}` (`ids`: only those instances); `update {link, showing,
sourceRevisionId, byPerson, establishedSource, descends, incomplete?, hint?}`; `locate {link, hint}` (modifies, no Undo); `repairHint {link, hint}`
(neither).
A `hint` on insert, relink or update is recorded only for a link that has none, or on an update from the established source: a different physical file
(identical content or not) never takes over a link. The host sends `repairHint` only for the established file, and save-time `linkHints` only for it.
Insert, relink and update are one Undo step each. The host re-reads the file's revision just before sending `update`.
`update.showing` is the host's compare-and-swap guard, not a list of versions to use: it is the `publishedContentHash` of every `linked.needed` entry for that `link` (one entry per version the link shows) as of when the host decided. At the write the page refuses `already-changed` if any accepted version of the link has another hash or documentId. `incomplete` is omitted unless the person accepted a candidate that lacks geometry (`linked.opened` `incompleteBodies`); never set it on an unattended update.

Reasons: `confirm` (show ONE confirmation, resend with `confirmed` = `protected`; asked again if the set has grown), `version-conflict` (resend with
`onConflict`), `ask` (an unattended update the page will not make: not the established file, not a descendant, manual mode, declined by Undo, or
protected), `circle`, `self`, `gone`, `incomplete`, `changed`, `unreadable`, `stale` (opened file released or document replaced), `busy`, `sketch`,
`presentation`, `refused`. A refusal changes nothing.

## Capability `designInsert.v1`: Import Layerling Files (Build 0070; additive, needs `ui.v1`)

The host owns the menu command (File > Import Layerling Files…) and the file panel; the editor owns the import. Its engine is "Insert into this design" (`insertDesignFile`: `importLylProject` + `placeInsertedDesign`), run for a list of files and committed ONCE.

| Direction | Message | Payload |
|---|---|---|
| editor -> host | `hello` offers `designInsert.v1`; granted in `hello.ok` only with `ui.v1` and a host that handles the result | |
| host -> editor | event `designInsert.insert` | `documentId`, `requestId`, `files`: 1-500 file descriptors exactly as `document.request.ok` sends them (`kind: "file"`, `fileName`, `byteLength`, `modifiedAt`, `url`: a one-file, token-guarded `layerling://app/__host__/doc/<token>`), in the order to import |
| editor -> host | request `designInsert.result` (answered `designInsert.result.ok`) | `documentId`, `requestId`, `imported: [{fileName, objectCount}]`, `failures: [{fileName, reason}]`: every file appears exactly once |
| page -> host | `ui.state.file.insertDesigns` (boolean) | the command can run now (3D, history view closed, not in Presentation Mode) |

Rules: bodies keep their saved coordinates (no centring, scaling or arranging); every body and group below it gets a fresh id (two files that share ids never collide); notes and project assets come along as for "Insert into this design"; Visual Groups metadata of the files is NOT imported. All files that went well are one history step (one Undo). A file that cannot be read or parsed, or has no bodies, is reported and skipped; the others still go in. If the design is closed or replaced, or the history view is opened, while the files are being read, nothing is added and every file is reported as not imported. In Sketch mode, in Presentation Mode, or while another insert runs, the whole request is refused the same way. The files are only read.


## Convert to Linked Smart Object (`linkedObjects.v1`, additive)

The person selects a group, and chooses "Convert to Linked Smart Object…" in the Group section of the Inspector (an action row `convertToLinked`: greyed, with the reason as its `hint`, when the group cannot be converted). The page sends `linked.convertRequested`. Then:

1. The host shows its Save panel (suggested name: the group's name), makes the new document's identity (`documentId`, `revisionId`), and sends `linked.extract` with an `uploadToken`, the chosen `destination`, and `linkHints` for the links inside the group.
2. The page answers `linked.extracted` (and `linked.progress` meanwhile). The host can send `linked.extractCancel` at any time until it sends the `convert` (no answer follows; an extraction that already answered is withdrawn).
3. The host writes the uploaded bytes VERBATIM at the chosen place (as for a save: a temporary file, then moved), checks `byteLength` and `sha256`, and sends `linked.open` for the file.
4. The host sends `linked.apply` with the operation `convert {groupId, extract: <the requestId of step 1>, hint}` and `opened`. The page checks that the document is the one extracted from, that the opened file's identity and publication are the ones announced, **that the bytes it read are the bytes it uploaded (SHA-256)**, that the group and the notes pinned inside it are unchanged, and that nothing makes it a circle; and then replaces the group in ONE edit.

**What the replacement is.** The group becomes an instance of the new document, in place: same id, same name, same place in the object order (its Visual Group memberships and any note pinned to the group go with the id), same pose (rotation, tilt, mirror), scale 1, visibility and shape lock carried. The new document holds the same group with its pose taken off, its box standing on the document's origin, which is the middle of the box's footprint at its foot. The group's own stretch stays inside it. A group directly inside a top-level bundle works the same way: the bundle is re-framed around the instance and its other parts stay where they were. The notes pinned to something INSIDE the group go to the new document (their last spot put into its frame) and leave the parent in the same edit; a note pinned to the group itself stays and stays pinned to the instance at the same physical spot. Undo restores the group and those notes in one step and never touches the file; Redo restores the instance from the history, not from the file.

**Refusals.** `ineligible` (with `problem`: `not-group`, `linked`, `hole`, `locked`, `bundle-locked`, `bundle-stretched`, `bundle-frame`, `tape`), `gone`, `changed` (the group or a note pinned inside it was edited since, or the file is not the one written), `stale` (the document was replaced, or the extraction is unknown), `circle`, `self`, `incomplete`. An edit of another object does not stop the conversion. A refusal changes nothing; **if the file was written, keep it and tell the person where it is**. Never write the new file over the parent's own file or over a file this document links (the page refuses the second when it is told `destination`).

**Hints.** For each link inside the group the new file records the host's `linkHints` entry, or else only where the source physically is (`absolutePath`, `bookmark`): never a path relative to the parent's folder.

Fixtures: `extract`, `extractCancel`, `apply.convert` (events), `extracted.ok`, `extracted.refused`, `convertRequested`, `result.ineligible` (requests from the page).
