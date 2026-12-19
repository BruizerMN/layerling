import { parseDocumentDescriptor, type FileDocumentDescriptor } from "@/lib/host/hostDocument";
import { parseFileIdentity, type FileIdentity } from "@/lib/fileIdentity";
import { readHints, type LinkHints } from "@/lib/lso/stored";
import type { ConflictChoice } from "@/lib/lso/commands";
import type { LinkStatus, LinkedOperation } from "@/lib/lso/hostSession";
import type { ProtectedInstance } from "@/lib/lso/protection";
import type { PackageCopyPlan } from "@/lib/lso/packageHost";

/**
 * The host protocol: the narrow, versioned contract between the Layerling editor and a native host (the macOS app).
 * Specification: README.md in this folder. Shared fixtures (fixtures/v1) are tested by both sides.
 *
 * Nothing here runs unless a native host is present (see hostBridge.ts): in a browser this file is only types and pure functions.
 */

/** The protocol versions this editor speaks. Raise MAX only together with the host and the README; MIN when a version is dropped. */
export const HOST_PROTOCOL_MIN = 1;
export const HOST_PROTOCOL_MAX = 3;

/** Protocol 2 adds native documents (docs: README.md, "Protocol v2"). Offered by the editor in `hello`, granted by the host in `hello.ok`. */
export const DOCUMENT_CAPABILITY = "document.open";
/** Protocol 3 adds saving (`document.save`): change tracking, the save exchange and its upload. */
export const SAVE_CAPABILITY = "document.save";
export const SAVE_PROTOCOL_MIN = 3;
/**
 * Additive capability (Build 0003, no protocol version change): the native shell's menus and Settings windows talk to the document page.
 * Offered by the editor in `hello`, granted by the host in `hello.ok`; needs protocol 3 and the document capability. A host or editor without
 * it simply never sends these messages.
 */
export const UI_CAPABILITY = "ui.v1";
/**
 * Build 0007 (additive, needs `ui.v1`): the host presents the page's contextual menus as real macOS menus. The page builds the items from its own state and
 * runs the chosen item's own function; the host only draws, tracks and reports (`menu.result`, `menu.highlight`).
 */
export const UI_MENU_CAPABILITY = "ui.menu.v1";
/**
 * Native toolbar prototype (additive, needs `ui.v1`): the host draws some ribbon groups as a native toolbar. The page publishes each group's tools with the state its own
 * rules give them (`ribbon.state`); the host asks the page to run one (`ribbon.invoke`) and tells it when its toolbar is on or off (`ribbon.native`).
 */
export const RIBBON_CAPABILITY = "ribbon.v1";
/**
 * Visual Groups palette (additive, needs `ui.v1`): the host draws a floating palette of the design's Visual Groups. The page publishes what it shows
 * (`visualGroups.state`, while the host says the palette is open: `visualGroups.watch`), asks the host for its chooser (`visualGroups.choose`) and carries
 * out what the palette asks for (`visualGroups.invoke`). The editor stays the only source of truth.
 */
export const VISUAL_GROUPS_CAPABILITY = "visualGroups.v1";
/**
 * Objects Sidebar (additive, needs `ui.v1`; Build 0114): the host draws the document's object hierarchy natively (an NSOutlineView). Three page -> host messages with
 * three different costs, so ordinary selection never retransmits the hierarchy: `objects.tree` (the whole hierarchy: only when its STRUCTURE changed or on a watch
 * restart), `objects.patch` (changed ROW PROPERTIES of an unchanged structure: names, hidden, locked, ... by id) and `objects.selection` (the selected ids only). The host
 * says whether anyone looks (`objects.watch`) and asks for changes with `objects.invoke`. The editor stays the only source of truth.
 */
export const OBJECTS_CAPABILITY = "objects.v1";
/** 052: the host presents a refused Move, Ungroup or Group itself (a document-modal sheet) when it grants this; without it the page shows its status notice as before. */
export const OBJECT_REFUSALS_CAPABILITY = "objects.refusals.v1";
/** 053: the host tells the page how hot the Mac is (`thermal.state`); the page draws the footer icon from it and asks the host to show its banner again (`ui.action` "thermalBannerShow"). Display only. */
export const THERMAL_CAPABILITY = "thermal.v1";
/**
 * `picture.v1` (053): File > Save Picture. The host asks the page for a PNG of the current view (`picture.capture`: its own `requestId`, whether the background is `transparent`, an upload token like a save's);
 * the page renders it offscreen with the one clean renderer (no overlays), uploads the bytes to the token's endpoint and answers `picture.captured` (the exact size, the scale actually used, the byte
 * length and SHA-256 so the host verifies what it received) or `picture.failed`. Nothing of the document changes.
 */
export const PICTURE_CAPABILITY = "picture.v1";
export type ThermalBannerLevel = "serious" | "critical";
export const THERMAL_STATES = ["nominal", "fair", "serious", "critical"] as const;
export type ThermalState = (typeof THERMAL_STATES)[number];
/**
 * Native Inspector (additive, needs `ui.v1`; Build 0142, Stage 1a Part II): the host draws the Inspector's rows natively and asks the page to carry out what the person did.
 * Everything about the protocol (message types, fields, ops, statuses) is defined once in `inspector-protocol.v1.json`, which is also the native repository's copy;
 * the constants below are read from it, and a test compares the native copy. The page publishes object-addressed rows (`inspector.context`, `inspector.values`) while
 * the host says it is watching (`inspector.watch`); the host sends edits by object id and row id (`inspector.invoke`) and a barrier (`inspector.flush`); the page
 * answers each edit with `inspector.ack` and the barrier with `inspector.flushed`. Interpretation, validation and modeling stay in the page.
 */
export const INSPECTOR_CAPABILITY = INSPECTOR_REGISTRY.capability;
export const INSPECTOR_OPS: readonly string[] = INSPECTOR_REGISTRY.ops;
export const INSPECTOR_GESTURE_PHASES: readonly string[] = INSPECTOR_REGISTRY.gesturePhases;
export const INSPECTOR_ACK_STATUSES: readonly string[] = INSPECTOR_REGISTRY.ackStatus;
export const INSPECTOR_MAX_OBJECT_IDS: number = INSPECTOR_REGISTRY.limits.maxObjectIds;
export const INSPECTOR_MAX_TEXT_LENGTH: number = INSPECTOR_REGISTRY.limits.maxTextLength;
export const OBJECTS_OPS = ["select", "focus", "rename", "setHidden", "setLocked", "setShapeLocked", "moveObjects", "addToGroup", "takeOutOfGroup", "reparent", "ungroup", "group", "openGroup", "finishGroup", "finishToLevel", "cancelGroup", "cancelGroupConfirmed", "isolation"] as const;
export const VISUAL_GROUPS_OPS = ["create", "rename", "delete", "toggleGroup", "toggleObject", "removeObject", "select", "assign", "pickResult", "move", "focusGroup", "renameObject", "lockGroup", "toggleObjectLock"] as const;
/**
 * Insert Layerling files (additive, needs `ui.v1`; Build 0070): the host owns the menu command and the file panel; the editor owns the import. The host sends
 * the chosen files as resource descriptors (`designInsert.insert`: the same kind of one-file, token-guarded url a document is opened from) and the editor puts
 * their bodies into the open design as ONE undoable step (the engine behind "Insert into this design"), then answers `designInsert.result` with what went in
 * and what did not, file by file. The files are only read.
 */
export const DESIGN_INSERT_CAPABILITY = "designInsert.v1";
/** Linked objects (additive; needs `ui.v1`): the host reads and finds linked files, the page validates them and changes the document. */
export const LINKED_CAPABILITY = "linkedObjects.v1";
/** The most files one insert may carry (the host panel is not limited; a bigger selection is refused with a message, never cut). */
export const DESIGN_INSERT_MAX_FILES = 500;
/** One entry of a native menu. `items` makes it a submenu. */
export interface NativeMenuItem {
  key: string;
  title: string;
  /** As the page writes shortcuts, "Ctrl+Shift+G" or a single letter; the host shows it as a macOS key equivalent (Ctrl = Command). */
  shortcut?: string;
  danger?: boolean;
  separatorBefore?: boolean;
  /** A colour dot before the title (#rrggbb). */
  color?: string;
  enabled?: boolean;
  checked?: boolean;
  items?: NativeMenuItem[];
}
/** Commands a host menu can send to a document page (`ui.command`). */
import { VIEW_COMMANDS } from "@/lib/viewCommands";
import INSPECTOR_REGISTRY from "@/lib/host/inspector-protocol.v1.json";
import { isValueCommand, validateCommandValue, type CommandValue } from "@/lib/commandValues";

export const UI_COMMANDS = ["repair.openMeshes", "meshRepair.confirmed", "mode.geometry", "mode.sketch", "focusMode.toggle", "ribbonPin.toggle", "search", "guide", "whatsNew", "shortcuts", "interactiveHelp", "inspector.toggle", "edit.undo", "edit.redo", "edit.history", "edit.cut", "edit.copy", "edit.paste", "edit.pasteInPlace", "edit.pasteToLocation", "view.setHome", "view.resetHome", "edit.duplicate", "edit.delete", "edit.deselectAll", "edit.selectSameColour", "edit.selectSameColourIncludingLocked", "view.objectList", "view.hideSelected", "view.unhideAll", "view.hideOthers", "view.visualGroupsOnly", "view.notes", "view.overhangs", "file.import", "file.export", "file.attachments", "presentation.enter", "presentation.exit", "presentation.standby", "settings.saveStartView", "settings.resetStartView", "settings.makeFitTest", ...VIEW_COMMANDS] as const;
export type UiCommand = (typeof UI_COMMANDS)[number];
/** The first protocol version that carries the document messages. */
export const DOCUMENT_PROTOCOL_MIN = 2;

/** The page must be served from the host's custom URL scheme; http(s) and file pages never talk to a host. */
export const HOST_SCHEME = "layerling:";
/** `window.webkit.messageHandlers.<name>`: the editor-to-host channel, a WKScriptMessageHandlerWithReply on the host. */
export const HOST_HANDLER_NAME = "layerlingHost";
/** `window.<key>`: the capability the host injects at document start (host identity, protocol range, session). Not a URL parameter. */
export const HOST_BOOTSTRAP_KEY = "__layerlingHostBootstrap";
/** `window.<key>.receive(event)`: the host-to-editor channel, installed by the editor only after a successful handshake. */
export const HOST_RECEIVER_KEY = "layerlingHostBridge";
export const EDITOR_NAME = "layerling";

export interface ProtocolRange {
  min: number;
  max: number;
}

/** Errors a host answers with. Unknown codes from a newer host are read as "internal". */
export const HOST_ERROR_CODES = [
  "unsupported-protocol",
  "protocol-mismatch",
  "bad-session",
  "bad-request",
  "not-ready",
  "internal",
  // protocol 2
  "unsupported-capability",
  "no-such-document",
  "document-changed",
  // protocol 3
  "save-rejected",
] as const;
export type HostErrorCode = (typeof HOST_ERROR_CODES)[number];

export interface HostError {
  code: HostErrorCode;
  message: string;
  /** Present on "unsupported-protocol": the versions the host speaks. */
  supported?: ProtocolRange;
}

export interface HostBootstrap {
  host: { name: string; version: string };
  protocol: ProtocolRange;
  session: string;
}

export interface Described {
  name: string;
  version: string;
}

// --- editor -> host requests ---------------------------------------------------------------------------------------------------------

export interface HelloRequest {
  id: string;
  session: string;
  type: "hello";
  /** `capabilities` (protocol 2): what the editor can do for the host beyond the basics, for example "document.open". Omitted by a v1-only editor. */
  payload: { editor: Described & { build: string }; protocol: ProtocolRange; capabilities?: string[] };
}
export interface ReadyRequest {
  id: string;
  session: string;
  type: "ready";
  protocol: number;
  payload: Record<string, never>;
}
export interface PingRequest {
  id: string;
  session: string;
  type: "ping";
  protocol: number;
  payload: { sentAt: number };
}
export interface PongRequest {
  id: string;
  session: string;
  type: "pong";
  protocol: number;
  payload: { inReplyTo: string };
}

// --- protocol 2: documents -------------------------------------------------------------------------------------------------------------

/** What the editor reports while it opens a document. */
export type DocumentPhase = "transfer" | "unpack" | "build";
/** Why an open failed, as the editor reports it. */
export const DOCUMENT_FAILURE_CODES = ["transfer-failed", "invalid-package", "unsupported-version", "out-of-memory", "cancelled", "internal"] as const;
export type DocumentFailureCode = (typeof DOCUMENT_FAILURE_CODES)[number];

export interface DocumentRequest {
  id: string;
  session: string;
  type: "document.request";
  protocol: number;
  payload: Record<string, never>;
}
export interface DocumentProgressRequest {
  id: string;
  session: string;
  type: "document.progress";
  protocol: number;
  payload: { documentId: string; phase: DocumentPhase; loaded?: number; total?: number };
}
export interface DocumentOpenedRequest {
  id: string;
  session: string;
  type: "document.opened";
  protocol: number;
  payload: {
    documentId: string;
    /** The project id the document carries (a file's metadata.projectId, or one made for a new document): document metadata, distinct from the transient runtime id. */
    projectId: string | null;
    projectName: string;
    stats: { rootObjects: number; historyStates: number };
    timings: { transferMs: number; importMs: number; hydrateMs: number };
    /** Mesh relief (cadMeshRelief.ts): how many bodies it re-meshed while opening. Reported, never silent. */
    meshRelief: { bodies: number };
    /** Always false: nothing was written to the browser library. */
    repack: false;
    /** Build 0152: what an imported Layerling file carried that was left out; the host tells the person. */
    omitted?: string[];
    /** The identity the opened file carries (format 2); null for a new document, format 1 and an imported Layerling file. */
    fileIdentity: FileIdentity | null;
  };
}
export interface DocumentFailedRequest {
  id: string;
  session: string;
  type: "document.failed";
  protocol: number;
  payload: { documentId: string; code: DocumentFailureCode; message: string };
}

// --- protocol 3: saving ------------------------------------------------------------------------------------------------------------------

export type SavePhase = "wait" | "snapshot" | "serialize" | "compress" | "upload";
export const SAVE_FAILURE_CODES = ["serialize-failed", "too-large", "out-of-memory", "cancelled", "interaction-timeout", "upload-failed", "internal", "group-editing"] as const;
export type SaveFailureCode = (typeof SAVE_FAILURE_CODES)[number];

/** Build 0003 (`ui.v1`): what the native menus need to know about the document page. Sent on change only. */
export interface UiStateRequest {
  id: string;
  session: string;
  type: "ui.state";
  protocol: number;
  payload: { documentId: string; state: { mode: "geometry" | "sketch"; sketchEnabled: boolean; focusMode: boolean; ribbonPinned: boolean; inspectorVisible?: boolean } & Record<string, unknown> };
}
/** Prototype (`ribbon.v1`): the ribbon groups the host draws natively, with each tool's state. Sent on change only. */
export interface RibbonStateRequest {
  id: string;
  session: string;
  type: "ribbon.state";
  protocol: number;
  payload: { documentId: string; state: { mode: "geometry" | "sketch"; groups: Array<{ id: string; label: string; kind: "menu" | "button" | "buttons"; tools: Array<{ id: string; label: string; enabled: boolean; active: boolean; hint: string | null; shortcut: string | null; icon: string; toggle?: boolean; prominent?: boolean; separatorBefore?: boolean }> }> } };
}
/** `objects.v1`: the whole object hierarchy (`rows`, nested through `items`), tagged with a revision the later messages refer to. */
export interface ObjectsTreeRequest {
  id: string;
  session: string;
  type: "objects.tree";
  protocol: number;
  payload: { documentId: string; rev: number; readOnly: boolean; rows: unknown[] };
}
/** `objects.v1`: changed properties of rows that exist (the structure is the one of revision `baseRev`); `rev` is the new revision. */
export interface ObjectsPatchRequest {
  id: string;
  session: string;
  type: "objects.patch";
  protocol: number;
  payload: { documentId: string; baseRev: number; rev: number; rows: unknown[] };
}
/** `objects.v1`: the selected object ids, in selection order, for the hierarchy of revision `rev`. */
export interface ObjectsSelectionRequest {
  id: string;
  session: string;
  type: "objects.selection";
  protocol: number;
  payload: { documentId: string; rev: number; ids: string[] };
}
/** `objects.v1` (Build 0116): the object the Objects Sidebar has navigational FOCUS on (inside a closed group; not an engine selection), or null. */
export interface ObjectsFocusRequest {
  id: string;
  session: string;
  type: "objects.focus";
  protocol: number;
  payload: { documentId: string; rev: number; id: string | null };
}
/**
 * `objects.v1` (Build 0138): the state of Workspace View Isolation for this document window, for the Objects Sidebar's toggle, the View menu's check mark and their tooltips. `enabled`: the mode is on; `paused`: a Group Editing
 * session is open (the mode yields to it and resumes after); `shown`: how many objects are shown (null: everything is, or nothing is isolated). The page is the single source of truth; sent on change only, whether or not the
 * Objects tab is visible.
 */
export interface ObjectsIsolationRequest {
  id: string;
  session: string;
  type: "objects.isolation";
  protocol: number;
  payload: { documentId: string; enabled: boolean; paused: boolean; shown: number | null };
}
/**
 * `objects.refusals.v1` (052): a Move (`reparent`), Ungroup or Group that the person asked for was refused. `message` is the page's own text (what was refused and why, ending "Nothing was changed.");
 * `title` is a short heading. Sent only to a host that granted the capability, and then INSTEAD of the status notice.
 */
export interface PictureCapturedRequest {
  id: string;
  session: string;
  type: "picture.captured";
  protocol: number;
  payload: { documentId: string; requestId: string; width: number; height: number; scale: number; length: number; sha256: string };
}
export interface PictureFailedRequest {
  id: string;
  session: string;
  type: "picture.failed";
  protocol: number;
  payload: { documentId: string; requestId: string; code: "not-ready" | "design-changed" | "colours-failed" | "capture-failed" | "upload-failed" | "cancelled" | "unavailable"; message: string };
}
export interface ObjectsRefusedRequest {
  id: string;
  session: string;
  type: "objects.refused";
  protocol: number;
  payload: { documentId: string; op: "reparent" | "ungroup" | "group"; title: string; message: string };
}
/** `visualGroups.v1`: what the palette shows (groups with their aggregate eye, members with name and own hidden flag, the selected members). Sent on change only. */
export interface VisualGroupsStateRequest {
  id: string;
  session: string;
  type: "visualGroups.state";
  protocol: number;
  payload: { documentId: string; state: { readOnly: boolean; groups: unknown[]; selected: string[] } };
}
/** `visualGroups.v1`: show the host's chooser for the group these objects should go into. The answer is an `assign` command; Cancel sends nothing. */
export interface VisualGroupsChooseRequest {
  id: string;
  session: string;
  type: "visualGroups.choose";
  protocol: number;
  payload: { documentId: string; mode: "add" | "move"; objectIds: string[]; groups: unknown[]; newGroupOnly?: boolean };
}
/** `visualGroups.v1`: objects from different Visual Groups are being merged: the host asks which group the new object goes into. The answer is the command `pickResult` with this `requestId`. */
export interface VisualGroupsPickRequest {
  id: string;
  session: string;
  type: "visualGroups.pick";
  protocol: number;
  payload: { documentId: string; requestId: string; operation: string; objectCount: number; candidates: Array<{ id: string; name: string; count: number }> };
}
/** `designInsert.v1`: how an insert ended. Every file the host sent appears exactly once, in `imported` or in `failures` (`objectCount` counts top-level objects). */
export interface DesignInsertResultRequest {
  id: string;
  session: string;
  type: "designInsert.result";
  protocol: number;
  payload: { documentId: string; requestId: string; imported: Array<{ fileName: string; objectCount: number; omitted?: string[] }>; failures: Array<{ fileName: string; reason: string }> };
}
/** `linkedObjects.v1`: the three things the page tells the host (lib/lso/hostSession.ts builds their payloads). */
export interface LinkedRequest {
  id: string;
  session: string;
  type: "linked.opened" | "linked.progress" | "linked.result" | "linked.needed" | "linked.packageReferences" | "linked.packageCopied" | "linked.extracted" | "linked.convertRequested";
  protocol: number;
  payload: { documentId: string } & Record<string, unknown>;
}
/** Build 0007 (`ui.menu.v1`): show a native menu at a point of the page. Answered at once; the choice comes back as the event `menu.result`. */
export interface MenuShowRequest {
  id: string;
  session: string;
  type: "menu.show";
  protocol: number;
  payload: { documentId: string; menuId: string; x: number; y: number; label?: string; items: NativeMenuItem[] };
}
/** Build 0003 (`ui.v1`): the page asks the host to open one of its windows (the Settings window or this document's Document Settings window). */
export interface UiActionRequest {
  id: string;
  session: string;
  type: "ui.action";
  protocol: number;
  payload: { documentId: string; action: "openSettings" | "openDocumentSettings" | "enterPresentation" | "showMeasureTape" | "showMeasureCornerRuler" | "showMeasureProtractor" | "confirmClearMeasurements" | "showSectionView" | "toggleObjectsTab" | "confirmCancelGroupEditing" | "confirmMeshRepair" | "thermalBannerShow" | "thermalBannerDismiss" | "pasteToLocationPrompt" | "pasteToLocationRefused"; /** 0.5.4 (`pasteToLocationPrompt`): the sheet's fields as the Inspector shows them (document units), how many objects, and the convention (`from`); (`pasteToLocationRefused`): why the typed fields were not used. */ fields?: { x: string; y: string; z: string }; count?: number; from?: "centre" | "edge"; message?: string; /** Build 0124 (`confirmMeshRepair`): what a repair would change. */ meshes?: number; objects?: number; /** Build 0125 (`confirmMeshRepair`): why it is offered (absent = "command"); `scanMs` is a diagnostic only. */ source?: "command" | "load"; scanMs?: number };
}
/** Build 0003 (`ui.v1`): the document's own settings, for its Document Settings window. Sent only while that window is watching. */
export interface SettingsStateRequest {
  id: string;
  session: string;
  type: "settings.state";
  protocol: number;
  payload: { documentId: string; workspace: Record<string, unknown>; snap: string; hasStartView: boolean };
}
export interface DocumentChangedRequest {
  id: string;
  session: string;
  type: "document.changed";
  protocol: number;
  /** `revision` grows with every persistent change; `dirty` says whether the document now differs from what was last saved (or opened). */
  payload: { documentId: string; revision: number; dirty: boolean; /** Build 0121: a group is open for editing (an unresolved editing transaction); absent means false. */ editing?: boolean };
}
export interface SaveProgressRequest {
  id: string;
  session: string;
  type: "document.save.progress";
  protocol: number;
  payload: { documentId: string; saveId: string; phase: SavePhase; loaded?: number; total?: number };
}
export interface SaveCommitRequest {
  id: string;
  session: string;
  type: "document.save.commit";
  protocol: number;
  payload: {
    documentId: string;
    saveId: string;
    /** The revision and signature of the snapshot that was packaged: what the host may call saved. */
    revision: number;
    signature: string;
    byteLength: number;
    sha256: string;
    stats: { rootObjects: number; nodes: number; meshObjects: number };
    timings: { waitMs: number; snapshotMs: number; serializeMs: number; uploadMs: number };
    thumbnail: boolean;
    /** The document was saved without what linking documents show: why. */
    publicationOmitted?: "timeout" | "too-large" | "failed";
  };
}
export interface SaveFailedRequest {
  id: string;
  session: string;
  type: "document.save.failed";
  protocol: number;
  payload: { documentId: string; saveId: string; code: SaveFailureCode; message: string };
}
/** `inspector.v1`: the object-addressed rows the Inspector shows for the current selection (`ctxId` names this publication, `rev` its structure). */
export interface InspectorContextRequest {
  id: string;
  session: string;
  type: "inspector.context";
  protocol: number;
  payload: { documentId: string; ctxId: number; rev: number; kind: "none" | "single" | "multi"; objectIds: string[]; rows: unknown[] };
}
/** `inspector.v1`: changed values of rows of the context `ctxId`/`rev` (display only: never a reason to refuse or reorder a write). */
export interface InspectorValuesRequest {
  id: string;
  session: string;
  type: "inspector.values";
  protocol: number;
  payload: { documentId: string; ctxId: number; rev: number; rows: unknown[] };
}
/** `inspector.v1`: the answer to one `inspector.invoke`; `row` is the row as it is NOW, authoritative. */
export interface InspectorAckRequest {
  id: string;
  session: string;
  type: "inspector.ack";
  protocol: number;
  payload: { documentId: string; opId: string; seq: number; objectId: string; rowId: string; status: string; message?: string; row?: Record<string, unknown> };
}
/** `inspector.v1`: every edit sent before the `inspector.flush` with this token has been applied. */
export interface InspectorFlushedRequest {
  id: string;
  session: string;
  type: "inspector.flushed";
  protocol: number;
  payload: { documentId: string; token: string };
}
/** `inspector.v1` (Stage 1b): the Inspector's whole-panel context (Project tab, nothing selected, a tool, a nested object, several objects, or `fallback`: the page still shows one object's rows). */
export interface InspectorSurfaceRequest {
  id: string;
  session: string;
  type: "inspector.surface";
  protocol: number;
  payload: { documentId: string; rev: number; tab: "project" | "object"; dock: { x: number; y: number; width: number; height: number } | null; kind: string; model?: Record<string, unknown> };
}
/** `inspector.v1` (Stage 1b): the answer to one `inspector.act`. */
export interface InspectorActAckRequest {
  id: string;
  session: string;
  type: "inspector.actAck";
  protocol: number;
  payload: { documentId: string; opId: string; seq: number; status: string; message?: string; /** 0.5.4: the text of `position.copy` (the position as plain text, in millimetres). */ text?: string };
}
export const INSPECTOR_SURFACE_HANDLES = (INSPECTOR_REGISTRY as { surfaceHandles: string[] }).surfaceHandles;
export const INSPECTOR_SURFACE_ACTIONS = (INSPECTOR_REGISTRY as { surfaceActions: string[] }).surfaceActions;
export interface InspectorActPayload { documentId: string; opId: string; seq: number; action: string; objectIds?: string[]; args?: Record<string, unknown> }
/** One `inspector.invoke` as the page accepts it (validated against `inspector-protocol.v1.json`). */
export interface InspectorInvokePayload {
  documentId: string;
  opId: string;
  seq: number;
  objectIds: string[];
  rowId: string;
  op: "setValue" | "step" | "choose" | "toggle" | "reset" | "action" | "gesture";
  text?: string;
  value?: number | boolean | string;
  dir?: 1 | -1;
  modifiers?: { shift?: boolean; ctrl?: boolean; alt?: boolean };
  openedWith?: string | null;
  baseline?: number;
  /** A drag of a field's name, sideways points from where it began (a gesture change). */
  pixels?: number;
  /** A slider knob, in the field's units (a gesture change). */
  position?: number;
  /** A step: the seq of the previous edit of this row it was made on top of. */
  follows?: number;
  /** Package B: the fields of a confirmed sheet. */
  values?: Record<string, string | number | boolean>;
  gesture?: { id: string; phase: "begin" | "change" | "end" | "cancel" };
}

export type HostRequest =
  | InspectorContextRequest
  | InspectorValuesRequest
  | InspectorAckRequest
  | InspectorFlushedRequest
  | RibbonStateRequest
  | ObjectsTreeRequest
  | ObjectsPatchRequest
  | ObjectsSelectionRequest
  | ObjectsFocusRequest
  | ObjectsIsolationRequest
  | ObjectsRefusedRequest
  | PictureCapturedRequest
  | PictureFailedRequest
  | VisualGroupsStateRequest
  | VisualGroupsChooseRequest
  | VisualGroupsPickRequest
  | DesignInsertResultRequest
  | LinkedRequest
  | HelloRequest
  | ReadyRequest
  | PingRequest
  | PongRequest
  | DocumentRequest
  | DocumentProgressRequest
  | DocumentOpenedRequest
  | DocumentFailedRequest
  | DocumentChangedRequest
  | UiStateRequest
  | UiActionRequest
  | MenuShowRequest
  | SettingsStateRequest
  | SaveProgressRequest
  | SaveCommitRequest
  | SaveFailedRequest;

// --- host -> editor ---------------------------------------------------------------------------------------------------------------------

/** Answers to requests, as the host returns them from the message handler's reply. */
export interface HelloOk {
  protocol: number;
  host: Described;
  capabilities: string[];
}
export type OkTypeFor = {
  hello: "hello.ok";
  ready: "ready.ok";
  ping: "ping.ok";
  pong: "pong.ok";
  "document.request": "document.request.ok";
  "document.progress": "document.progress.ok";
  "document.opened": "document.opened.ok";
  "document.failed": "document.failed.ok";
  "document.changed": "document.changed.ok";
  "ui.state": "ui.state.ok";
  "ui.action": "ui.action.ok";
  "menu.show": "menu.show.ok";
  "settings.state": "settings.state.ok";
  "document.save.progress": "document.save.progress.ok";
  "document.save.commit": "document.save.commit.ok";
  "document.save.failed": "document.save.failed.ok";
};

export type ParsedResponse =
  | { kind: "ok"; type: string; payload: Record<string, unknown> }
  | { kind: "error"; error: HostError }
  | { kind: "invalid"; reason: string };

/** Pushed by the host through `window.layerlingHostBridge.receive(event)`. The editor answers a ping with a "pong" request. */
export type HostEvent =
  | { session: string; protocol: number; id: string; type: "ping"; payload: Record<string, never> }
  /** Protocol 2: the host is closing or reloading the document; the editor abandons an open in progress. */
  | { session: string; protocol: number; id: string; type: "document.cancel"; payload: { documentId: string } }
  /** `linkedObjects.v1`. `documentId` is this window's; a linked file's identity is `sourceDocumentId`; `link` is the document's link key. */
  | { session: string; protocol: number; id: string; type: "linked.open"; payload: { documentId: string; requestId: string; file: FileDocumentDescriptor; compile?: { budgetMs?: number } } }
  | { session: string; protocol: number; id: string; type: "linked.release"; payload: { documentId: string; requestId: string } }
  | { session: string; protocol: number; id: string; type: "linked.apply"; payload: { documentId: string; requestId: string; operation: LinkedOperation; opened?: string; confirmed?: ProtectedInstance[]; onConflict?: ConflictChoice } }
  | { session: string; protocol: number; id: string; type: "linked.setUpdateMode"; payload: { documentId: string; requestId: string; mode: "automatic" | "manual" } }
  /** Package Project: one saved document at a time; the open document is not involved (lso/packageHost.ts). */
  | { session: string; protocol: number; id: string; type: "linked.extract"; payload: { documentId: string; requestId: string; groupId: string; uploadToken: string; fileIdentity: FileIdentity; fileName?: string; destination?: { absolutePath?: string }; linkHints?: LinkHints } }
  | { session: string; protocol: number; id: string; type: "linked.extractCancel"; payload: { documentId: string; requestId: string } }
  | { session: string; protocol: number; id: string; type: "linked.packageCancel"; payload: { documentId: string; requestId: string } }
  | { session: string; protocol: number; id: string; type: "linked.packageRead"; payload: { documentId: string; requestId: string; file: FileDocumentDescriptor } }
  | { session: string; protocol: number; id: string; type: "linked.packageCopy"; payload: { documentId: string; requestId: string; file: FileDocumentDescriptor; plan: PackageCopyPlan; saveId: string; uploadToken: string } }
  | { session: string; protocol: number; id: string; type: "linked.state"; payload: { documentId: string; link: string; status: LinkStatus } }
  /** Protocol 3: package the document now. `fileName` (no extension) is the native name the design takes. `uploadToken` names this save's upload endpoint.
   *  `fileIdentity` is written into the package as it is; required unless `reason` is "export-layerling" (a Layerling file has none). */
  | { session: string; protocol: number; id: string; type: "document.save"; payload: { documentId: string; saveId: string; uploadToken: string; fileName: string | null; reason: string; fileIdentity?: FileIdentity; linkHints?: LinkHints } }
  | { session: string; protocol: number; id: string; type: "document.save.cancel"; payload: { documentId: string; saveId: string } }
  /** The save was committed to the file: `signature` is now the saved one. */
  | { session: string; protocol: number; id: string; type: "document.saved"; payload: { documentId: string; saveId: string; revision: number; signature: string; fileName: string | null } }
  /** The native file name changed (first save, Save As, Finder rename); it is authoritative. */
  | { session: string; protocol: number; id: string; type: "document.renamed"; payload: { documentId: string; fileName: string } }
  /** Build 0003 (`ui.v1`): a menu command for this document page. */
  | { session: string; protocol: number; id: string; type: "ui.command"; payload: { documentId: string; command: UiCommand; value?: CommandValue } }
  /** Build 0003 (`ui.v1`): the Document Settings window changed these document settings; the page applies them like its own settings window did. */
  | { session: string; protocol: number; id: string; type: "settings.apply"; payload: { documentId: string; workspace: Record<string, unknown>; snap: string | null } }
  /** Build 0007 (`ui.menu.v1`): how a native menu ended. `key` null: dismissed without a choice. */
  | { session: string; protocol: number; id: string; type: "menu.result"; payload: { documentId: string; menuId: string; key: string | null; shift: boolean } }
  /** Build 0007 (`ui.menu.v1`): the item under the pointer or the keyboard while the menu is open (null: none). */
  | { session: string; protocol: number; id: string; type: "menu.highlight"; payload: { documentId: string; menuId: string; key: string | null } }
  /** Prototype (`ribbon.v1`): run this tool, as its ribbon button would. The page checks its own rules first. */
  | { session: string; protocol: number; id: string; type: "ribbon.invoke"; payload: { documentId: string; toolId: string } }
  /** 0.5.4 (`ui.v1`): the Paste to Location sheet was confirmed: the three fields exactly as typed (text; the page reads them with the Inspector's own number entry). */
  | { session: string; protocol: number; id: string; type: "paste.location"; payload: { documentId: string; x: string; y: string; z: string } }
  /** 053 (`thermal.v1`): the warning banner the host wants shown now (`level` null: none). The page draws exactly this, in the viewport, and keeps no policy of its own. */
  | { session: string; protocol: number; id: string; type: "thermal.banner"; payload: { level: ThermalBannerLevel | null; text: string } }
  /** 053 (`picture.v1`): capture the current view as a PNG and upload it to `uploadToken`'s endpoint; answered by `picture.captured` or `picture.failed`. */
  | { session: string; protocol: number; id: string; type: "picture.capture"; payload: { documentId: string; requestId: string; transparent: boolean; uploadToken: string } }
  /** 053 (`thermal.v1`): the Mac's thermal state, sent on connect and on every change. An unknown value reads as nominal. */
  | { session: string; protocol: number; id: string; type: "thermal.state"; payload: { state: ThermalState } }
  /** Prototype (`ribbon.v1`): the host's native toolbar is on or off for this document. */
  | { session: string; protocol: number; id: string; type: "ribbon.native"; payload: { documentId: string; enabled: boolean } }
  /** `objects.v1`: the Objects Sidebar asks for this; the page checks it and uses its own functions. */
  | { session: string; protocol: number; id: string; type: "objects.invoke"; payload: { documentId: string; op: string; args: Record<string, unknown> } }
  /** `objects.v1`: the Objects tab is visible (the page publishes `objects.tree`, `objects.patch`, `objects.selection`) or not. Turning it on makes the page send the whole hierarchy again. */
  | { session: string; protocol: number; id: string; type: "objects.watch"; payload: { documentId: string; watching: boolean } }
  /** `inspector.v1`: the host is showing the Inspector (the page publishes `inspector.context`/`inspector.values`) or not. Turning it on makes the page publish the whole context again. */
  | { session: string; protocol: number; id: string; type: "inspector.watch"; payload: { documentId: string; watching: boolean; handles?: string[] } }
  /** `inspector.v1` (Stage 1b): one action of the Inspector's whole-panel contexts (select a tab, rename a nested object, Hole for several objects...); answered `inspector.actAck`. */
  | { session: string; protocol: number; id: string; type: "inspector.act"; payload: InspectorActPayload }
  /** `inspector.v1`: one edit of one row of one object; the page answers with `inspector.ack`. */
  | { session: string; protocol: number; id: string; type: "inspector.invoke"; payload: InspectorInvokePayload }
  /** `inspector.v1`: a barrier; the page answers with `inspector.flushed` once every earlier edit has been applied. */
  | { session: string; protocol: number; id: string; type: "inspector.flush"; payload: { documentId: string; token: string } }
  /** `visualGroups.v1`: the palette asks for this; the page checks it and uses its own functions. */
  | { session: string; protocol: number; id: string; type: "visualGroups.invoke"; payload: { documentId: string; op: string; args: Record<string, unknown> } }
  /** `visualGroups.v1`: the palette is open (the page publishes `visualGroups.state`) or closed. */
  | { session: string; protocol: number; id: string; type: "visualGroups.watch"; payload: { documentId: string; watching: boolean } }
  /** `designInsert.v1`: put the bodies of these files into the open design (one undo step) and answer with `designInsert.result` for `requestId`. */
  | { session: string; protocol: number; id: string; type: "designInsert.insert"; payload: { documentId: string; requestId: string; files: FileDocumentDescriptor[]; source?: "layerling" | "hundchen" } }
  /** Build 0003 (`ui.v1`): the Document Settings window opened or closed; the page sends `settings.state` while it is open. */
  | { session: string; protocol: number; id: string; type: "settings.watch"; payload: { documentId: string; watching: boolean } }
  /** The file was changed by another application (not reloaded automatically). */
  | { session: string; protocol: number; id: string; type: "document.externalChange"; payload: { documentId: string } };

// --- pure helpers -----------------------------------------------------------------------------------------------------------------------

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const isText = (value: unknown): value is string => typeof value === "string" && value.length > 0;
const isVersionNumber = (value: unknown): value is number => typeof value === "number" && Number.isInteger(value) && value >= 1;

const isLinkKey = (value: unknown): value is string => isText(value) && value.length <= 64;
const isTexts = (value: unknown): value is string[] => Array.isArray(value) && value.every(isText);

function parseLinkedOperation(value: unknown): LinkedOperation | null {
  if (!isRecord(value)) return null;
  const { kind, link, existingLink, ids } = value;
  const hint = value.hint === undefined ? undefined : isRecord(value.hint) ? readHints({ link: value.hint }).link ?? {} : null;
  if (hint === null || (existingLink !== undefined && !isLinkKey(existingLink))) return null;
  const known = { ...(existingLink ? { existingLink } : {}), ...(hint ? { hint } : {}) };
  if (kind === "insert") return isText(value.name) ? { kind, name: value.name.slice(0, 200), ...known } : null;
  if (kind === "convert") return isText(value.groupId) && isText(value.extract) ? { kind, groupId: value.groupId, extract: value.extract, ...(hint ? { hint } : {}) } : null;
  if (!isLinkKey(link)) return null;
  if (kind === "relink") return ids === undefined || (isTexts(ids) && ids.length > 0) ? { kind, link, ...(ids ? { ids } : {}), ...known } : null;
  if (kind === "locate" || kind === "repairHint") return hint ? { kind, link, hint } : null;
  if (kind !== "update") return null;
  const { showing, sourceRevisionId, byPerson, establishedSource, descends, incomplete } = value;
  if (!isTexts(showing) || !isText(sourceRevisionId) || typeof byPerson !== "boolean" || typeof establishedSource !== "boolean" || typeof descends !== "boolean") return null;
  return { kind, link, showing: [...showing].sort(), sourceRevisionId, byPerson, establishedSource, descends, ...(incomplete === true ? { incomplete } : {}), ...(hint ? { hint } : {}) };
}

type LinkedEventType = "linked.open" | "linked.release" | "linked.apply" | "linked.setUpdateMode" | "linked.state" | "linked.packageRead" | "linked.packageCopy" | "linked.packageCancel" | "linked.extract" | "linked.extractCancel";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const HASH = /^[0-9a-f]{64}$/;
const isUuid = (value: unknown): value is string => typeof value === "string" && UUID.test(value);

/** Bounded: at most 1,000 linked versions and 10,000 dependencies in one document. */
function parsePackagePlan(value: unknown): PackageCopyPlan | null {
  if (!isRecord(value) || !isUuid(value.newDocumentId) || !isUuid(value.newRevisionId) || !isRecord(value.references)) return null;
  const areDependencies = (list: unknown) => list === undefined || (Array.isArray(list) && list.length <= 10_000 && list.every((entry) => isRecord(entry) && isUuid(entry.sourceDocumentId) && isUuid(entry.newDocumentId)
    && typeof entry.designContentHash === "string" && HASH.test(entry.designContentHash) && typeof entry.publishedContentHash === "string" && HASH.test(entry.publishedContentHash)));
  const areTargets = (targets: Record<string, unknown>, limit: number, isKey: (key: string) => boolean) => Object.keys(targets).length <= limit
    && Object.entries(targets).every(([key, to]) => isKey(key) && isRecord(to) && isUuid(to.newDocumentId) && isUuid(to.newRevisionId) && isText(to.relativePath) && to.relativePath.length <= 1024 && areDependencies(to.dependencies));
  if (!areTargets(value.references, 1000, (key) => key.length <= 64)) return null;
  if (value.links !== undefined && !(isRecord(value.links) && areTargets(value.links, 10_000, isLinkKey))) return null;
  if (!areDependencies(value.dependencies)) return null;
  return value as unknown as PackageCopyPlan;
}

/** The `linkedObjects.v1` events. */
function parseLinkedEvent(type: string, payload: Record<string, unknown>): { type: LinkedEventType; payload: Record<string, unknown> } | { invalid: string } {
  const { documentId, requestId } = payload;
  const bad = { invalid: `${type} payload is incomplete` };
  if (!isText(documentId)) return bad;
  if (type === "linked.state") {
    const { link, status } = payload;
    const statuses = ["available", "missing", "ambiguous", "divergent", "unreadable", "unavailable"];
    return isLinkKey(link) && isText(status) && statuses.includes(status) ? { type, payload: { documentId, link, status } } : bad;
  }
  if (!isText(requestId)) return bad;
  if (type === "linked.packageRead" || type === "linked.packageCopy") {
    const file = parseDocumentDescriptor(payload.file);
    if ("invalid" in file || file.kind !== "file") return bad;
    if (type === "linked.packageRead") return { type, payload: { documentId, requestId, file } };
    const plan = parsePackagePlan(payload.plan);
    const { saveId, uploadToken } = payload;
    return plan && isText(saveId) && isText(uploadToken) ? { type, payload: { documentId, requestId, file, plan, saveId, uploadToken } } : bad;
  }
  if (type === "linked.extract") {
    const { groupId, uploadToken, fileName, destination } = payload;
    const identity = parseFileIdentity(payload.fileIdentity);
    const place = destination === undefined ? undefined : isRecord(destination) && (destination.absolutePath === undefined || (typeof destination.absolutePath === "string" && destination.absolutePath.length <= 16_384)) ? { ...(typeof destination.absolutePath === "string" ? { absolutePath: destination.absolutePath } : {}) } : null;
    if (!isText(groupId) || !isText(uploadToken) || !identity || (fileName !== undefined && !isText(fileName)) || place === null) return bad;
    if (payload.linkHints !== undefined && !isRecord(payload.linkHints)) return bad;
    return { type, payload: { documentId, requestId, groupId, uploadToken, fileIdentity: identity, ...(fileName ? { fileName } : {}), ...(place ? { destination: place } : {}), ...(payload.linkHints ? { linkHints: readHints(payload.linkHints) } : {}) } };
  }
  if (type === "linked.release" || type === "linked.packageCancel" || type === "linked.extractCancel") return { type, payload: { documentId, requestId } };
  if (type === "linked.setUpdateMode") {
    const { mode } = payload;
    return mode === "automatic" || mode === "manual" ? { type, payload: { documentId, requestId, mode } } : bad;
  }
  if (type === "linked.open") {
    const file = parseDocumentDescriptor(payload.file);
    if ("invalid" in file || file.kind !== "file") return bad;
    // `compile`: when the file has no publication of its current design, work one out (read only), within this many milliseconds.
    const compile = payload.compile;
    if (compile !== undefined && !(isRecord(compile) && (compile.budgetMs === undefined || (typeof compile.budgetMs === "number" && compile.budgetMs >= 1000 && compile.budgetMs <= 600_000)))) return bad;
    return { type, payload: { documentId, requestId, file, ...(compile ? { compile: { ...(typeof (compile as Record<string, unknown>).budgetMs === "number" ? { budgetMs: (compile as { budgetMs: number }).budgetMs } : {}) } } : {}) } };
  }
  if (type !== "linked.apply") return { invalid: `unknown event ${type}` };
  const operation = parseLinkedOperation(payload.operation);
  const { opened, confirmed, onConflict } = payload;
  if (!operation || (opened !== undefined && !isText(opened))) return bad;
  if (operation.kind !== "locate" && operation.kind !== "repairHint" && !opened) return bad;
  if (onConflict !== undefined && onConflict !== "keep-current" && onConflict !== "use-new-for-all") return bad;
  const named = (entry: unknown) => isRecord(entry) && isText(entry.id) && Array.isArray(entry.holders) && entry.holders.every((holder) => isRecord(holder) && isText(holder.id));
  if (confirmed !== undefined && !(Array.isArray(confirmed) && confirmed.every(named))) return bad;
  return { type, payload: { documentId, requestId, operation, ...(opened ? { opened } : {}), ...(confirmed ? { confirmed } : {}), ...(onConflict ? { onConflict } : {}) } };
}

export function parseProtocolRange(value: unknown): ProtocolRange | null {
  if (!isRecord(value) || !isVersionNumber(value.min) || !isVersionNumber(value.max) || value.min > value.max) return null;
  return { min: value.min, max: value.max };
}

function parseDescribed(value: unknown): Described | null {
  return isRecord(value) && isText(value.name) && isText(value.version) ? { name: value.name, version: value.version } : null;
}

/** What the host injected, or null when it is missing or malformed. */
export function parseHostBootstrap(value: unknown): HostBootstrap | null {
  if (!isRecord(value)) return null;
  const host = parseDescribed(value.host);
  const protocol = parseProtocolRange(value.protocol);
  if (!host || !protocol || !isText(value.session) || value.session.length < 8) return null;
  return { host, protocol, session: value.session };
}

/** The highest version both sides speak, or null. */
export function negotiateProtocol(a: ProtocolRange, b: ProtocolRange): number | null {
  const highest = Math.min(a.max, b.max);
  return highest >= Math.max(a.min, b.min) ? highest : null;
}

function parseError(value: unknown): HostError | null {
  if (!isRecord(value) || !isText(value.message) || typeof value.code !== "string") return null;
  const known = (HOST_ERROR_CODES as readonly string[]).includes(value.code);
  const supported = value.supported === undefined ? undefined : (parseProtocolRange(value.supported) ?? undefined);
  const message = known ? value.message : `${value.message} (host code "${value.code}")`;
  return { code: known ? (value.code as HostErrorCode) : "internal", message, ...(supported ? { supported } : {}) };
}

/** Reads a host reply to the request `id`; `expectedType` is the success type for that request (for example "hello.ok"). */
export function parseHostResponse(value: unknown, id: string, expectedType: string): ParsedResponse {
  if (!isRecord(value)) return { kind: "invalid", reason: "reply is not an object" };
  if (value.id !== id) return { kind: "invalid", reason: `reply is for request "${String(value.id)}", not "${id}"` };
  if (value.ok === false) {
    const error = parseError(value.error);
    return error ? { kind: "error", error } : { kind: "invalid", reason: "error reply without a valid error" };
  }
  if (value.ok !== true) return { kind: "invalid", reason: "reply has no boolean ok" };
  if (value.type !== expectedType) return { kind: "invalid", reason: `reply type "${String(value.type)}", expected "${expectedType}"` };
  if (!isRecord(value.payload)) return { kind: "invalid", reason: "reply has no payload object" };
  return { kind: "ok", type: expectedType, payload: value.payload };
}

export function parseHelloOk(payload: Record<string, unknown>): HelloOk | null {
  const host = parseDescribed(payload.host);
  if (!host || !isVersionNumber(payload.protocol) || !Array.isArray(payload.capabilities) || !payload.capabilities.every((c) => typeof c === "string")) return null;
  return { protocol: payload.protocol, host, capabilities: payload.capabilities as string[] };
}

export function parseHostEvent(value: unknown): HostEvent | { invalid: string } {
  if (!isRecord(value)) return { invalid: "event is not an object" };
  if (!isText(value.session) || !isVersionNumber(value.protocol) || !isText(value.id)) return { invalid: "event needs session, protocol and id" };
  if (!isRecord(value.payload)) return { invalid: "event has no payload object" };
  if (value.type === "ping") return { session: value.session, protocol: value.protocol, id: value.id, type: "ping", payload: {} };
  if (value.type === "document.cancel") {
    if (!isText(value.payload.documentId)) return { invalid: "document.cancel needs a documentId" };
    return { session: value.session, protocol: value.protocol, id: value.id, type: "document.cancel", payload: { documentId: value.payload.documentId } };
  }
  const documentId = value.payload.documentId;
  const saveId = value.payload.saveId;
  const base = { session: value.session, protocol: value.protocol, id: value.id };
  if (typeof value.type === "string" && value.type.startsWith("linked.")) {
    const parsed = parseLinkedEvent(value.type, value.payload);
    return "invalid" in parsed ? parsed : ({ ...base, ...parsed } as HostEvent);
  }
  if (value.type === "document.save") {
    if (!isText(documentId) || !isText(saveId) || !isText(value.payload.uploadToken)) return { invalid: "document.save needs documentId, saveId and uploadToken" };
    const reason = typeof value.payload.reason === "string" ? value.payload.reason : "save";
    let fileIdentity: FileIdentity | undefined;
    if (reason !== "export-layerling") {
      const parsed = parseFileIdentity(value.payload.fileIdentity);
      if (!parsed) return { invalid: "document.save needs fileIdentity with lowercase UUIDs documentId and revisionId" };
      fileIdentity = parsed;
    }
    return { ...base, type: "document.save", payload: { documentId, saveId, uploadToken: value.payload.uploadToken, fileName: typeof value.payload.fileName === "string" ? value.payload.fileName : null, reason, ...(fileIdentity ? { fileIdentity } : {}), ...(value.payload.linkHints ? { linkHints: readHints(value.payload.linkHints) } : {}) } };
  }
  if (value.type === "ui.command") {
    if (!(isText(documentId) && typeof value.payload.command === "string" && (UI_COMMANDS as readonly string[]).includes(value.payload.command))) return { invalid: "ui.command needs documentId and a known command" };
    const command = value.payload.command as UiCommand;
    // Build 0103: a command that takes a typed value must carry a valid one; every other command must carry none.
    if (isValueCommand(command)) {
      const typed = validateCommandValue(command, value.payload.value);
      return typed ? { ...base, type: "ui.command", payload: { documentId, command, value: typed } } : { invalid: `ui.command ${command} needs a valid typed value` };
    }
    if (value.payload.value !== undefined) return { invalid: `ui.command ${command} takes no value` };
    return { ...base, type: "ui.command", payload: { documentId, command } };
  }
  if (value.type === "settings.apply") {
    return isText(documentId) && isRecord(value.payload.workspace)
      ? { ...base, type: "settings.apply", payload: { documentId, workspace: value.payload.workspace, snap: typeof value.payload.snap === "string" ? value.payload.snap : null } }
      : { invalid: "settings.apply needs documentId and a workspace object" };
  }
  if (value.type === "menu.result") {
    return isText(documentId) && isText(value.payload.menuId) && (value.payload.key === null || isText(value.payload.key)) && typeof value.payload.shift === "boolean"
      ? { ...base, type: "menu.result", payload: { documentId, menuId: value.payload.menuId, key: value.payload.key as string | null, shift: value.payload.shift } }
      : { invalid: "menu.result needs documentId, menuId, key (or null) and shift" };
  }
  if (value.type === "menu.highlight") {
    return isText(documentId) && isText(value.payload.menuId) && (value.payload.key === null || isText(value.payload.key))
      ? { ...base, type: "menu.highlight", payload: { documentId, menuId: value.payload.menuId, key: value.payload.key as string | null } }
      : { invalid: "menu.highlight needs documentId, menuId and key (or null)" };
  }
  if (value.type === "ribbon.invoke") {
    return isText(documentId) && isText(value.payload.toolId) ? { ...base, type: "ribbon.invoke", payload: { documentId, toolId: value.payload.toolId } } : { invalid: "ribbon.invoke needs documentId and toolId" };
  }
  if (value.type === "picture.capture") {
    return isText(documentId) && isText(value.payload.requestId) && typeof value.payload.transparent === "boolean" && isText(value.payload.uploadToken)
      ? { ...base, type: "picture.capture", payload: { documentId, requestId: value.payload.requestId, transparent: value.payload.transparent, uploadToken: value.payload.uploadToken } }
      : { invalid: "picture.capture needs documentId, requestId, transparent and uploadToken" };
  }
  if (value.type === "paste.location") {
    const field = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length <= 64;
    return isText(documentId) && field(value.payload.x) && field(value.payload.y) && field(value.payload.z)
      ? { ...base, type: "paste.location", payload: { documentId, x: value.payload.x, y: value.payload.y, z: value.payload.z } }
      : { invalid: "paste.location needs documentId and the x, y and z fields as short text" };
  }
  if (value.type === "thermal.banner") {
    const level = value.payload.level === "serious" || value.payload.level === "critical" ? (value.payload.level as ThermalBannerLevel) : null;
    return { ...base, type: "thermal.banner", payload: { level, text: level && typeof value.payload.text === "string" ? value.payload.text : "" } };
  }
  if (value.type === "thermal.state") {
    const state = (THERMAL_STATES as readonly unknown[]).includes(value.payload.state) ? (value.payload.state as ThermalState) : "nominal";
    return { ...base, type: "thermal.state", payload: { state } };
  }
  if (value.type === "ribbon.native") {
    return isText(documentId) && typeof value.payload.enabled === "boolean" ? { ...base, type: "ribbon.native", payload: { documentId, enabled: value.payload.enabled } } : { invalid: "ribbon.native needs documentId and enabled" };
  }
  if (value.type === "inspector.watch") {
    if (!(isText(documentId) && typeof value.payload.watching === "boolean")) return { invalid: "inspector.watch needs documentId and watching" };
    const handles = value.payload.handles;
    if (handles !== undefined && !(Array.isArray(handles) && handles.length <= INSPECTOR_SURFACE_HANDLES.length && handles.every((h) => typeof h === "string" && INSPECTOR_SURFACE_HANDLES.includes(h)))) return { invalid: "inspector.watch handles must be known surface handles" };
    return { ...base, type: "inspector.watch", payload: { documentId, watching: value.payload.watching, ...(handles ? { handles: handles as string[] } : {}) } };
  }
  if (value.type === "inspector.act") {
    const p = value.payload;
    if (!isText(documentId) || !isText(p.opId) || !isFiniteNumber(p.seq) || !Number.isInteger(p.seq) || p.seq < 0) return { invalid: "inspector.act needs documentId, opId and a sequence number" };
    if (typeof p.action !== "string" || !INSPECTOR_SURFACE_ACTIONS.includes(p.action)) return { invalid: "inspector.act needs a known action" };
    if (p.objectIds !== undefined && !(Array.isArray(p.objectIds) && p.objectIds.length <= INSPECTOR_MAX_OBJECT_IDS && p.objectIds.every(isText))) return { invalid: "inspector.act objectIds must be ids" };
    if (p.args !== undefined && (!isRecord(p.args) || JSON.stringify(p.args).length > 4096)) return { invalid: "inspector.act args must be a small object" };
    return { ...base, type: "inspector.act", payload: { documentId, opId: p.opId, seq: p.seq, action: p.action, ...(p.objectIds ? { objectIds: p.objectIds as string[] } : {}), ...(p.args ? { args: p.args as Record<string, unknown> } : {}) } };
  }
  if (value.type === "inspector.flush") {
    return isText(documentId) && isText(value.payload.token) ? { ...base, type: "inspector.flush", payload: { documentId, token: value.payload.token } } : { invalid: "inspector.flush needs documentId and token" };
  }
  if (value.type === "inspector.invoke") {
    const invoke = parseInspectorInvoke(value.payload);
    return "invalid" in invoke ? invoke : { ...base, type: "inspector.invoke", payload: invoke };
  }
  if (value.type === "objects.invoke") {
    return isText(documentId) && typeof value.payload.op === "string" && (OBJECTS_OPS as readonly string[]).includes(value.payload.op) && isRecord(value.payload.args)
      ? { ...base, type: "objects.invoke", payload: { documentId, op: value.payload.op, args: value.payload.args } }
      : { invalid: "objects.invoke needs documentId, a known op and args" };
  }
  if (value.type === "objects.watch") {
    return isText(documentId) && typeof value.payload.watching === "boolean" ? { ...base, type: "objects.watch", payload: { documentId, watching: value.payload.watching } } : { invalid: "objects.watch needs documentId and watching" };
  }
  if (value.type === "visualGroups.invoke") {
    return isText(documentId) && typeof value.payload.op === "string" && (VISUAL_GROUPS_OPS as readonly string[]).includes(value.payload.op) && isRecord(value.payload.args)
      ? { ...base, type: "visualGroups.invoke", payload: { documentId, op: value.payload.op, args: value.payload.args } }
      : { invalid: "visualGroups.invoke needs documentId, a known op and args" };
  }
  if (value.type === "visualGroups.watch") {
    return isText(documentId) && typeof value.payload.watching === "boolean" ? { ...base, type: "visualGroups.watch", payload: { documentId, watching: value.payload.watching } } : { invalid: "visualGroups.watch needs documentId and watching" };
  }
  if (value.type === "designInsert.insert") {
    if (!isText(documentId) || !isText(value.payload.requestId) || !Array.isArray(value.payload.files) || value.payload.files.length === 0 || value.payload.files.length > DESIGN_INSERT_MAX_FILES) {
      return { invalid: `designInsert.insert needs documentId, requestId and 1-${DESIGN_INSERT_MAX_FILES} files` };
    }
    const files: FileDocumentDescriptor[] = [];
    for (const entry of value.payload.files) {
      const descriptor = parseDocumentDescriptor(entry);
      if ("invalid" in descriptor || descriptor.kind !== "file") return { invalid: `designInsert.insert file: ${"invalid" in descriptor ? descriptor.invalid : "not a file descriptor"}` };
      files.push(descriptor);
    }
    if (value.payload.source !== undefined && value.payload.source !== "layerling" && value.payload.source !== "hundchen") return { invalid: "designInsert.insert source" };
    return { ...base, type: "designInsert.insert", payload: { documentId, requestId: value.payload.requestId, files, ...(value.payload.source === "hundchen" ? { source: value.payload.source } : {}) } };
  }
  if (value.type === "settings.watch") {
    return isText(documentId) && typeof value.payload.watching === "boolean" ? { ...base, type: "settings.watch", payload: { documentId, watching: value.payload.watching } } : { invalid: "settings.watch needs documentId and watching" };
  }
  if (value.type === "document.save.cancel") {
    return isText(documentId) && isText(saveId) ? { ...base, type: "document.save.cancel", payload: { documentId, saveId } } : { invalid: "document.save.cancel needs documentId and saveId" };
  }
  if (value.type === "document.saved") {
    if (!isText(documentId) || !isText(saveId) || typeof value.payload.revision !== "number" || typeof value.payload.signature !== "string") return { invalid: "document.saved needs documentId, saveId, revision and signature" };
    return { ...base, type: "document.saved", payload: { documentId, saveId, revision: value.payload.revision, signature: value.payload.signature, fileName: typeof value.payload.fileName === "string" ? value.payload.fileName : null } };
  }
  if (value.type === "document.renamed") {
    return isText(documentId) && isText(value.payload.fileName) ? { ...base, type: "document.renamed", payload: { documentId, fileName: value.payload.fileName } } : { invalid: "document.renamed needs documentId and fileName" };
  }
  if (value.type === "document.externalChange") {
    return isText(documentId) ? { ...base, type: "document.externalChange", payload: { documentId } } : { invalid: "document.externalChange needs documentId" };
  }
  return { invalid: `unknown event type "${String(value.type)}"` };
}

const isFiniteNumber = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);

/** Checks one `inspector.invoke` payload against the registry: a known op, ids, a row id, a sequence number, and only the optional fields the op takes, typed. */
export function parseInspectorInvoke(payload: Record<string, unknown>): InspectorInvokePayload | { invalid: string } {
  const documentId = payload.documentId;
  if (!isText(documentId) || !isText(payload.opId) || !isFiniteNumber(payload.seq) || !Number.isInteger(payload.seq) || payload.seq < 0) return { invalid: "inspector.invoke needs documentId, opId and a sequence number" };
  if (!Array.isArray(payload.objectIds) || payload.objectIds.length < 1 || payload.objectIds.length > INSPECTOR_MAX_OBJECT_IDS || !payload.objectIds.every(isText)) return { invalid: "inspector.invoke needs 1-" + INSPECTOR_MAX_OBJECT_IDS + " object ids" };
  if (!isText(payload.rowId)) return { invalid: "inspector.invoke needs a row id" };
  if (typeof payload.op !== "string" || !INSPECTOR_OPS.includes(payload.op)) return { invalid: "inspector.invoke needs a known op" };
  const out: InspectorInvokePayload = { documentId, opId: payload.opId, seq: payload.seq, objectIds: payload.objectIds as string[], rowId: payload.rowId, op: payload.op as InspectorInvokePayload["op"] };
  if (payload.text !== undefined) {
    if (typeof payload.text !== "string" || payload.text.length > INSPECTOR_MAX_TEXT_LENGTH) return { invalid: "inspector.invoke text must be a string of at most " + INSPECTOR_MAX_TEXT_LENGTH };
    out.text = payload.text;
  }
  if (payload.value !== undefined) {
    if (!(isFiniteNumber(payload.value) || typeof payload.value === "boolean" || typeof payload.value === "string")) return { invalid: "inspector.invoke value must be a finite number, a boolean or a string" };
    out.value = payload.value;
  }
  if (payload.dir !== undefined) {
    if (payload.dir !== 1 && payload.dir !== -1) return { invalid: "inspector.invoke dir must be 1 or -1" };
    out.dir = payload.dir;
  }
  if (payload.modifiers !== undefined) {
    if (!isRecord(payload.modifiers)) return { invalid: "inspector.invoke modifiers must be an object" };
    const m = payload.modifiers;
    out.modifiers = { shift: m.shift === true, ctrl: m.ctrl === true, alt: m.alt === true };
  }
  if (payload.openedWith !== undefined && payload.openedWith !== null) {
    if (typeof payload.openedWith !== "string") return { invalid: "inspector.invoke openedWith must be a string" };
    out.openedWith = payload.openedWith;
  }
  if (payload.baseline !== undefined) {
    if (!isFiniteNumber(payload.baseline)) return { invalid: "inspector.invoke baseline must be a finite number" };
    out.baseline = payload.baseline;
  }
  if (payload.pixels !== undefined) {
    if (!isFiniteNumber(payload.pixels)) return { invalid: "inspector.invoke pixels must be a finite number" };
    out.pixels = payload.pixels;
  }
  if (payload.position !== undefined) {
    if (!isFiniteNumber(payload.position)) return { invalid: "inspector.invoke position must be a finite number" };
    out.position = payload.position;
  }
  if (payload.values !== undefined) {
    const values = payload.values;
    if (!values || typeof values !== "object" || Array.isArray(values) || Object.entries(values as Record<string, unknown>).some(([key, v]) => !(typeof v === "boolean" || isFiniteNumber(v) || (typeof v === "string" && v.length <= (key === "data" ? 12_000_000 : 10_000))))) return { invalid: "inspector.invoke values must be a flat object of texts, numbers and booleans" };
    out.values = values as Record<string, string | number | boolean>;
  }
  if (payload.follows !== undefined) {
    if (!Number.isInteger(payload.follows) || (payload.follows as number) < 0) return { invalid: "inspector.invoke follows must be a seq" };
    out.follows = payload.follows as number;
  }
  if (payload.gesture !== undefined) {
    const g = payload.gesture;
    if (!isRecord(g) || !isText(g.id) || typeof g.phase !== "string" || !INSPECTOR_GESTURE_PHASES.includes(g.phase)) return { invalid: "inspector.invoke gesture needs an id and a phase" };
    out.gesture = { id: g.id, phase: g.phase as "begin" | "change" | "end" | "cancel" };
  }
  if (out.op === "gesture" && !out.gesture) return { invalid: "inspector.invoke op gesture needs a gesture" };
  return out;
}
