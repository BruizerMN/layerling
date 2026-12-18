"use client";

import { EyeOff, Minus, Plus, Presentation } from "lucide-react";
import { GridEyeIcon } from "@/components/GridEyeIcon";
import { WorkplaneGridIcon } from "@/components/WorkplaneGridIcon";
import { getWorkplaneVisible, subscribeWorkplaneVisible } from "@/lib/workplaneDisplay";
import { hiddenObjectsLabel } from "@/lib/hiddenObjects";
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import type { CSSProperties } from "react";
import { createPortal } from "react-dom";
import { ZOOM_PRESET_PERCENTS, distanceFromPercent, distanceFromSlider, formatZoomPercent, getCameraController, getCameraStatus, parseZoomPercent, percentRange, sliderFromDistance, subscribeCameraStatus, zoomPercent, type CameraStatus } from "@/lib/cameraStatus";
import { setFooterSnapSlot } from "@/lib/footerSnap";
import { formatPlateValue, parsePlateInput, plateRange, plateSizePatch, plateSummary, plateUnitLabel } from "@/lib/plateSize";
import type { WorkplaneWorkspaceSettings } from "@/types/layerling";
import { getUiState, requestHostAction, subscribeUiState } from "@/lib/host/nativeUi";
import { getThermalState, showThermalBanner, subscribeThermal, thermalBannerApplies } from "@/lib/host/nativeThermal";
import { NATIVE_THERMAL_LABELS } from "@/lib/host/nativeStrings";

/**
 * The native app's status bar (Build 0003): replaces the browser footer in the macOS app only. It is a web bar inside the editor because
 * everything it shows - selection, object count, units, mode, the camera - is editor state that changes constantly; an AppKit bar would need all
 * of it streamed over the bridge. It reads that state from the editor and the camera on change only, and acts through the same functions as the
 * view bar, the mouse and the Model/View menus. Styled with system fonts and colours.
 */
/**
 * The zoom percentage as a compact pop-up menu: common percentages plus a field for a specific one. It uses the slider's own scale (percent of the
 * Home view) and the camera's own limits: a typed value outside them is clamped by the camera exactly as dragging the slider would be.
 */
function ZoomPercentMenu({ camera, onClose }: { camera: CameraStatus; onClose: () => void }) {
  const controller = getCameraController();
  const range = percentRange(camera.minDistance, camera.maxDistance);
  const current = zoomPercent(camera.distance);
  const [text, setText] = useState("");
  const [invalid, setInvalid] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    inputRef.current?.focus();
    const onPointer = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) onClose();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("pointerdown", onPointer, true);
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("pointerdown", onPointer, true);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [onClose]);
  const apply = (percent: number) => {
    controller?.setDistance(distanceFromPercent(percent));
    onClose();
  };
  const presets = ZOOM_PRESET_PERCENTS.filter((percent) => percent >= range.min && percent <= range.max);
  return (
    <div className="native-zoom-menu" role="menu" aria-label="Zoom percentage" ref={rootRef}>
      {presets.map((percent) => (
        <button key={percent} type="button" role="menuitemradio" aria-checked={Math.abs(current - percent) < percent * 0.005} className="native-zoom-menu-item" onClick={() => apply(percent)}>
          <span>{percent}%</span>
          {percent === 100 ? <small>Home view</small> : null}
        </button>
      ))}
      {/* Build 0096: the footer is where zoom lives in 3D and in Sketch; Zoom to Selection belongs beside the percentages. */}
      <button type="button" role="menuitem" className="native-zoom-menu-item" onClick={() => { controller?.focusSelection(); onClose(); }}>
        <span>Zoom to Selection</span>
      </button>
      <form
        className="native-zoom-menu-custom"
        onSubmit={(event) => {
          event.preventDefault();
          const value = parseZoomPercent(text);
          if (value === null) return setInvalid(true);
          apply(Math.min(range.max, Math.max(range.min, value)));
        }}
      >
        <input
          ref={inputRef}
          type="text"
          inputMode="decimal"
          aria-label="Zoom percentage"
          aria-invalid={invalid}
          placeholder={`${formatZoomPercent(camera.distance).replace("%", "")} %`}
          value={text}
          onChange={(event) => {
            setText(event.target.value);
            setInvalid(false);
          }}
          title={`Enter a percentage from ${range.min < 10 ? range.min.toFixed(1) : Math.round(range.min)} to ${Math.round(range.max)}`}
        />
      </form>
    </div>
  );
}

/**
 * The build plate's Width and Depth as a compact popover above the footer's plate label. It edits the workspace's own `width` / `depth` (the editor's one
 * update, `onApply`); Enter or Apply commits valid values, Escape or a click outside cancels and changes nothing. Shown and typed in the document's units.
 */
function PlateEditor({ anchor, workspace, widthMm, depthMm, onApply, onClose }: {
  anchor: DOMRect;
  workspace: Pick<WorkplaneWorkspaceSettings, "units" | "scale" | "accuracy">;
  widthMm: number;
  depthMm: number;
  onApply: (widthMm: number, depthMm: number) => void;
  onClose: () => void;
}) {
  const [width, setWidth] = useState(() => formatPlateValue(widthMm, workspace));
  const [depth, setDepth] = useState(() => formatPlateValue(depthMm, workspace));
  const [touched, setTouched] = useState(false);
  const rootRef = useRef<HTMLFormElement>(null);
  const firstRef = useRef<HTMLInputElement>(null);
  const [position, setPosition] = useState<{ left: number; bottom: number }>({ left: anchor.left, bottom: window.innerHeight - anchor.top + 6 });
  const unit = plateUnitLabel(workspace);
  const range = plateRange(workspace);
  const parsedWidth = parsePlateInput(width, workspace);
  const parsedDepth = parsePlateInput(depth, workspace);
  const valid = parsedWidth.ok && parsedDepth.ok;
  const changed = valid && (Math.abs(parsedWidth.mm - widthMm) > 1e-6 || Math.abs(parsedDepth.mm - depthMm) > 1e-6);

  useLayoutEffect(() => {
    const element = rootRef.current;
    if (element) {
      const { width: w } = element.getBoundingClientRect();
      setPosition({ left: Math.max(8, Math.min(anchor.left, window.innerWidth - w - 8)), bottom: window.innerHeight - anchor.top + 6 });
    }
    firstRef.current?.focus();
    firstRef.current?.select();
  }, [anchor]);

  useEffect(() => {
    const onPointer = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) onClose();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("pointerdown", onPointer, true);
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("resize", onClose);
    window.addEventListener("blur", onClose);
    return () => {
      window.removeEventListener("pointerdown", onPointer, true);
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("resize", onClose);
      window.removeEventListener("blur", onClose);
    };
  }, [onClose]);

  const apply = () => {
    setTouched(true);
    if (!parsedWidth.ok || !parsedDepth.ok) return;
    if (changed) onApply(parsedWidth.mm, parsedDepth.mm);
    onClose();
  };
  const field = (label: string, value: string, set: (text: string) => void, parsed: typeof parsedWidth, ref?: React.Ref<HTMLInputElement>) => (
    <label className="native-plate-field">
      <span>{label}</span>
      <input
        ref={ref}
        type="text"
        inputMode="decimal"
        value={value}
        aria-label={`Build plate ${label.toLowerCase()} in ${unit}`}
        aria-invalid={!parsed.ok}
        onFocus={(event) => event.currentTarget.select()}
        onChange={(event) => set(event.currentTarget.value)}
      />
      <em>{unit}</em>
      {!parsed.ok && (touched || value.trim() === "" || value !== "") ? <small role="alert">{parsed.error}</small> : null}
    </label>
  );
  return createPortal(
    <form
      ref={rootRef}
      className="native-plate-editor"
      role="dialog"
      aria-label="Build plate size"
      style={{ left: position.left, bottom: position.bottom }}
      onSubmit={(event) => {
        event.preventDefault();
        apply();
      }}
    >
      <strong>Build plate</strong>
      {field("Width", width, setWidth, parsedWidth, firstRef)}
      {field("Depth", depth, setDepth, parsedDepth)}
      <p className="native-plate-hint">{range.min}–{range.max} {unit}</p>
      <div className="native-plate-actions">
        <button type="button" onClick={onClose}>Cancel</button>
        <button type="submit" className="primary" disabled={!valid}>Apply</button>
      </div>
    </form>,
    document.body,
  );
}

export function NativeStatusBar({
  objectCount,
  hiddenCount,
  presentation = false,
  standby = false,
  onToggleStandby,
  onExitPresentation,
  selectionLabel,
  unitsLabel,
  plate,
  workspace,
  onPlateChange,
}: {
  objectCount: number;
  /** The document's hidden objects (lib/hiddenObjects.ts): the same count as the Inspector's banner. */
  hiddenCount: number;
  /** Presentation Mode: the footer holds only the Exit button (centred in the window), a grid toggle and the zoom controls. */
  presentation?: boolean;
  /** Presentation Mode is on standby: the model is hidden, the zoom and grid controls rest. */
  standby?: boolean;
  onToggleStandby?: () => void;
  onExitPresentation?: () => void;
  selectionLabel: string;
  unitsLabel: string;
  /** The build plate, in millimetres. */
  plate: { width: number; depth: number };
  /** Only what is needed to show and read lengths in the document's units. */
  workspace: Pick<WorkplaneWorkspaceSettings, "units" | "scale" | "accuracy">;
  onPlateChange: (widthMm: number, depthMm: number) => void;
}) {
  const [plateAnchor, setPlateAnchor] = useState<DOMRect | null>(null);
  void plateSizePatch;
  const camera = useSyncExternalStore(subscribeCameraStatus, getCameraStatus, () => null);
  const [zoomMenuOpen, setZoomMenuOpen] = useState(false);
  // Whether this window shows the workplane (lib/workplaneDisplay.ts): the viewport's own switch, a view setting only (nothing of the document). The Presentation Mode grid
  // button below and the workplane button in the controls drive and show the same state; entering a presentation remembers it and leaving restores it (LayerlingEditor).
  const gridVisible = useSyncExternalStore(subscribeWorkplaneVisible, getWorkplaneVisible, () => true);
  const ui = useSyncExternalStore(subscribeUiState, getUiState, () => null);
  const controller = getCameraController();
  const position = camera ? sliderFromDistance(camera.distance, camera.minDistance, camera.maxDistance) : 0;
  const mode = ui?.mode ?? "geometry";

  return (
    <footer className="dashboard-legal editor-legal native-status-bar" aria-label="Status bar" data-presentation={presentation ? "on" : undefined} data-standby={presentation && standby ? "on" : undefined}>
      {presentation ? (
        <>
          <button type="button" className="native-presentation-button native-presentation-exit" data-presentation-exit onClick={onExitPresentation} title="Exit Presentation Mode (Esc)">
            Exit Presentation Mode
          </button>
          <button type="button" className="native-presentation-standby" data-presentation-standby onClick={onToggleStandby} title={standby ? "Resume the presentation (Space)" : "Show the standby screen (Space)"}>
            {standby ? "Resume" : "Standby"}
          </button>
        </>
      ) : null}
      <div className="native-status-group native-status-info">
        <span className="native-status-item" data-status="selection" title="Selection">{selectionLabel}</span>
        <span className="native-status-sep" aria-hidden="true" />
        <span className="native-status-item" data-status="objects" title="Objects in the model">{objectCount === 1 ? "1 object" : `${objectCount} objects`}</span>
        {hiddenCount > 0 ? (
          <>
            <span className="native-status-sep" aria-hidden="true" />
            <span className="native-status-item native-status-hidden" data-status="hidden" title="Hidden objects (View > Unhide All)"><EyeOff size={12} aria-hidden="true" />{hiddenObjectsLabel(hiddenCount)}</span>
          </>
        ) : null}
        <span className="native-status-sep" aria-hidden="true" />
        <span className="native-status-item" data-status="units" title="Measurement units">{unitsLabel}</span>
        <span className="native-status-sep" aria-hidden="true" />
        <button
          type="button"
          className="native-status-item native-status-plate"
          data-status="plate"
          title="Edit the build plate size"
          aria-haspopup="dialog"
          aria-expanded={plateAnchor !== null}
          onClick={(event) => {
            // Read the rectangle NOW: React may run the updater after the event's currentTarget has been cleared.
            const rect = event.currentTarget.getBoundingClientRect();
            setPlateAnchor((open) => (open ? null : rect));
          }}
        >
          {plateSummary(plate.width, plate.depth, workspace)}
        </button>
        {plateAnchor ? <PlateEditor anchor={plateAnchor} workspace={workspace} widthMm={plate.width} depthMm={plate.depth} onApply={onPlateChange} onClose={() => setPlateAnchor(null)} /> : null}
        <span className="native-status-sep" aria-hidden="true" />
        <span className="native-status-item" data-status="mode" title="Editing mode (Model menu)">
          {mode === "sketch" ? "Sketch" : "3D Editor"}
          {mode === "geometry" && camera ? ` · ${camera.orthographic ? "Orthographic" : "Perspective"}` : ""}
        </span>
      </div>
      <div className="native-status-group native-status-controls">
        <ThermalIcon />
        {presentation ? (
          <button
            type="button"
            className="native-status-button"
            data-presentation-grid
            aria-label="Show grid"
            title={gridVisible ? "Hide the grid" : "Show the grid"}
            aria-pressed={gridVisible}
            disabled={standby}
            onClick={() => {
              const next = !gridVisible;
              window.layerlingWorkplaneDisplay?.(next);
            }}
          >
            <GridEyeIcon size={15} strokeWidth={2.1} crossed={!gridVisible} aria-hidden="true" />
          </button>
        ) : null}
        {!presentation && mode === "geometry" ? (
          // Show / Hide Workplane (Build 0075): the viewport's existing plate switch (the eye in the camera bar). No aria-pressed: the label says what the button will do, and the
          // icon (a grid, or the grid with a slash) shows the state without colour.
          <button
            type="button"
            className="native-status-button"
            data-workplane-toggle
            data-workplane-hidden={gridVisible ? undefined : "true"}
            aria-label={gridVisible ? "Hide Workplane" : "Show Workplane"}
            title={gridVisible ? "Hide Workplane" : "Show Workplane"}
            onClick={() => window.layerlingWorkplaneDisplay?.(!gridVisible)}
          >
            <WorkplaneGridIcon size={15} strokeWidth={1.9} slashed={!gridVisible} aria-hidden="true" />
          </button>
        ) : null}
        {/* Build 0136: the Inspector toggle left the footer (View menu, shortcut and toolbar still show and hide it); the icon button that enters Presentation Mode took its place and the old text button is gone. */}
        {!presentation && mode === "geometry" ? (
          <button type="button" className="native-status-button" data-presentation-enter aria-label="Enter Presentation Mode" title="Enter Presentation Mode (⌃⌘P)" onClick={() => requestHostAction("enterPresentation")}>
            <Presentation size={14} aria-hidden="true" />
          </button>
        ) : null}
        <span className="native-status-sep" aria-hidden="true" />
        {/* The Snap Grid selector and the mm/in chooser: the editor's own control, shown here (footerSnap.ts). */}
        <div className="native-status-snap" ref={setFooterSnapSlot} />
        <span className="native-status-sep native-status-snap-sep" aria-hidden="true" />
        <div className="native-zoom" role="group" aria-label="Zoom" data-disabled={camera ? undefined : "true"}>
          <button type="button" className="native-status-button" aria-label="Zoom out" title="Zoom out" disabled={!camera} onClick={() => controller?.zoomOut()}>
            <Minus size={13} aria-hidden="true" />
          </button>
          <input
            type="range"
            className="native-zoom-slider"
            style={{ "--zoom-pos": `${Math.round(position * 1000) / 10}%` } as CSSProperties}
            aria-label="Zoom"
            min={0}
            max={1000}
            step={1}
            value={Math.round(position * 1000)}
            disabled={!camera}
            onChange={(event) => {
              if (camera) controller?.setDistance(distanceFromSlider(Number(event.target.value) / 1000, camera.minDistance, camera.maxDistance));
            }}
            onDoubleClick={() => controller?.home()}
            title="Zoom (double-click for the home view)"
          />
          <button type="button" className="native-status-button" aria-label="Zoom in" title="Zoom in" disabled={!camera} onClick={() => controller?.zoomIn()}>
            <Plus size={13} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="native-zoom-value"
            data-status="zoom"
            title="Choose or enter a zoom percentage (relative to the home view)"
            aria-haspopup="menu"
            aria-expanded={zoomMenuOpen}
            disabled={!camera}
            onClick={() => setZoomMenuOpen((open) => !open)}
          >
            {camera ? formatZoomPercent(camera.distance) : "—"}
          </button>
          {zoomMenuOpen && camera ? <ZoomPercentMenu camera={camera} onClose={() => setZoomMenuOpen(false)} /> : null}
        </div>
      </div>
    </footer>
  );
}


/**
 * 053: how hot the Mac is, as the host last said it (lib/host/nativeThermal.ts). Always drawn once the host has said (fixed 20 x 20 box, one viewBox for the four glyphs, so a change of
 * state only repaints and nothing in the footer moves); absent before that and without the capability. The mercury rises with the level and Critical adds an exclamation mark, so the
 * state never rests on colour alone. A click asks the host to show its warning again, and only means something at Serious and Critical.
 */
const THERMAL_MERCURY_TOP = { nominal: 13, fair: 10, serious: 7, critical: 4.5 } as const;
function ThermalIcon() {
  const state = useSyncExternalStore(subscribeThermal, getThermalState, () => null);
  if (!state) return null;
  const label = NATIVE_THERMAL_LABELS[state];
  const top = THERMAL_MERCURY_TOP[state];
  const live = thermalBannerApplies(state);
  return (
    <>
      <button
        type="button"
        className="native-status-button native-thermal"
        data-thermal={state}
        data-status="thermal"
        aria-label={label}
        title={label}
        aria-disabled={live ? undefined : "true"}
        onClick={() => { if (live) showThermalBanner(); }}
      >
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M7 14V5a2.5 2.5 0 0 1 5 0v9a4.5 4.5 0 1 1-5 0Z" />
          <circle cx="9.5" cy="17.5" r="2.2" fill="currentColor" stroke="none" />
          <rect x="8.75" y={top} width="1.5" height={15.5 - top} fill="currentColor" stroke="none" />
          {state === "critical" ? (
            <>
              <path d="M18.5 5v6" />
              <circle cx="18.5" cy="15" r="1.1" fill="currentColor" stroke="none" />
            </>
          ) : null}
        </svg>
      </button>
      <span className="native-status-sep" aria-hidden="true" />
    </>
  );
}
