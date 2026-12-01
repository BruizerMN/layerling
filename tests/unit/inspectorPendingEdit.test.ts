// @vitest-environment jsdom
import { createElement } from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";
import { commitPendingInspectorEdit } from "@/lib/inspectorPendingEdit";
import { InspectorOwnerContext, ShapePropertyRows } from "@/components/workplane/ShapeInspector";
import { DEFAULT_WORKPLANE_WORKSPACE } from "@/lib/workplaneSettings";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement | null = null;
let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  host = null;
  root = null;
});

describe("commitPendingInspectorEdit (Build 0141)", () => {
  it("asks a focused field of the docked Inspector to leave, and only that", () => {
    const dock = document.createElement("aside");
    dock.className = "native-inspector-dock";
    const inside = document.createElement("input");
    const outside = document.createElement("input");
    dock.appendChild(inside);
    document.body.append(dock, outside);
    inside.focus();
    expect(document.activeElement).toBe(inside);
    expect(commitPendingInspectorEdit()).toBe(true);
    expect(document.activeElement).not.toBe(inside);
    outside.focus();
    expect(commitPendingInspectorEdit()).toBe(false);          // the browser edition's panel and any other field: untouched
    expect(document.activeElement).toBe(outside);
    const button = document.createElement("button");
    dock.appendChild(button);
    button.focus();
    expect(commitPendingInspectorEdit()).toBe(false);          // only text fields hold a draft
    dock.remove();
    outside.remove();
  });
});

function setValue(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  act(() => {
    setter.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

function rows(owner: string, value: number, onChange: (v: number) => void) {
  return createElement(
    InspectorOwnerContext.Provider,
    { value: owner },
    createElement(ShapePropertyRows, { properties: [{ id: "x", label: "X", value, min: -1000, max: 1000, step: 1, onChange }], workspace: DEFAULT_WORKPLANE_WORKSPACE }),
  );
}

function numberField() {
  return Array.from(host!.querySelectorAll("input")).find((input) => input.type !== "range") as HTMLInputElement;
}

function mount(element: ReturnType<typeof rows>) {
  host = document.createElement("div");
  host.className = "native-inspector-dock";
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root!.render(element));
}

describe("a draft belongs to the object it was typed for (Build 0141)", () => {
  it("a pending value committed before the selection changes reaches the original object, and the next object starts clean", () => {
    const a: number[] = [];
    const b: number[] = [];
    mount(rows("A", 7, (v) => a.push(v)));
    act(() => numberField().focus());
    setValue(numberField(), "55");
    act(() => { commitPendingInspectorEdit(); });                 // what the press that changes the selection does first
    expect(a).toEqual([55]);                                      // to the ORIGINAL object
    act(() => root!.render(rows("B", -35, (v) => b.push(v))));
    expect(b).toEqual([]);                                        // never to the next one
    expect(numberField().value).not.toBe("55");
    expect(Number(numberField().value)).toBe(-35);
  });

  it("an uncommitted draft does not move to the object selected next, and is not committed to it by a later blur", () => {
    const a: number[] = [];
    const b: number[] = [];
    mount(rows("A", 7, (v) => a.push(v)));
    act(() => numberField().focus());
    setValue(numberField(), "55");
    act(() => root!.render(rows("B", -35, (v) => b.push(v))));    // a selection change that no press preceded
    expect(Number(numberField().value)).toBe(-35);                // the rows are the next object's own
    act(() => { numberField().focus(); });
    act(() => { numberField().blur(); });
    expect(b).toEqual([]);                                        // nothing was applied to the wrong object
  });

  it("an unchanged field commits nothing, and an ordinary Enter still commits", () => {
    const a: number[] = [];
    mount(rows("A", 7, (v) => a.push(v)));
    act(() => numberField().focus());
    act(() => { commitPendingInspectorEdit(); });
    expect(a).toEqual([]);                                        // no change, no transaction
    act(() => numberField().focus());
    setValue(numberField(), "12");
    act(() => { numberField().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
    expect(a).toEqual([12]);
  });
  it("control: the same object keeps its draft across a re-render, so the assertions above are about the owner and not about a draft that never existed", () => {
    mount(rows("A", 7, () => undefined));
    act(() => numberField().focus());
    setValue(numberField(), "55");
    act(() => root!.render(rows("A", 7, () => undefined)));
    expect(numberField().value).toBe("55");
  });
});
