// @vitest-environment jsdom
/*
 * Package C: the native app shows the editor's messages as banners, so the page says what kind each is. A result and a refusal must not look alike.
 */
import { afterEach, describe, expect, it } from "vitest";
import { noticeIsDone, noticeIsError, noticeIsSheet, noteNoticeText, NOTICE_DONE_KEYS } from "@/lib/noticeKind";
import { NOTICE_ERROR_KEYS, NOTICE_INFO_KEYS, NOTICE_SHEET_KEYS } from "@/lib/noticeClasses";
import { endNativeInstruction, reportNativeError, showNativeInstruction } from "@/lib/host/nativeErrors";
import { MESSAGES_EN as en } from "@/lib/messages.en";

const said: unknown[] = [];
const listen = () => { said.length = 0; (window as unknown as { webkit: unknown }).webkit = { messageHandlers: { layerlingErrors: { postMessage: (m: unknown) => said.push(m) } } }; };
afterEach(() => { delete (window as unknown as { webkit?: unknown }).webkit; });

describe("native messages", () => {
  it("a result worth saying is marked as done; a refusal is not", () => {
    for (const key of NOTICE_DONE_KEYS) {
      expect(NOTICE_ERROR_KEYS).not.toContain(key);
      expect(NOTICE_INFO_KEYS).not.toContain(key);
    }
    noteNoticeText("status.myShapeSaved", "\"star\" kept in the custom shapes in this browser");
    expect(noticeIsError("\"star\" kept in the custom shapes in this browser")).toBe(true);
    expect(noticeIsDone("\"star\" kept in the custom shapes in this browser")).toBe(true);
    noteNoticeText("status.contextProtected", "That is outside the group being edited, so it stays as it is");
    expect(noticeIsDone("That is outside the group being edited, so it stays as it is")).toBe(false);
  });

  it("routine confirmations are silent (P38): the result is plain to see", () => {
    const silent = ["status.iconReplaced", "status.iconTagAdded", "status.myShapeDeleted", "status.myShapeFolderCreated", "status.myShapeFolderDeleted", "status.myShapeInserted", "status.myShapeMovedOutOfFolder", "status.myShapeMovedToFolder"];
    for (const key of silent) {
      expect(NOTICE_INFO_KEYS, key).toContain(key);
      expect(NOTICE_ERROR_KEYS, key).not.toContain(key);
      expect(NOTICE_DONE_KEYS, key).not.toContain(key);
    }
    noteNoticeText("status.iconReplaced", "Icon replaced by \"star\"");
    expect(noticeIsError("Icon replaced by \"star\"")).toBe(false);          // not raised natively at all
  });

  it("a failure that leaves a file unwritten or a design unsaved is a sheet; an ordinary refusal is not", () => {
    for (const key of NOTICE_SHEET_KEYS) expect(NOTICE_INFO_KEYS, key).not.toContain(key);
    noteNoticeText("status.saveFileFailed", "Could not write to Plate.stl. Choose the file again with Export, Save as.");
    expect(noticeIsSheet("Could not write to Plate.stl. Choose the file again with Export, Save as.")).toBe(true);
    noteNoticeText("status.contextProtected", "That is outside the group being edited, so it stays as it is");
    expect(noticeIsSheet("That is outside the group being edited, so it stays as it is")).toBe(false);
    noteNoticeText("status.selectTwoToGroup", "Select at least two shapes to group");
    expect(noticeIsSheet("Select at least two shapes to group")).toBe(false);
  });

  it("sends the kind with the message, and the instruction with its cancel", () => {
    expect(reportNativeError("x")).toBe(false);
    listen();
    reportNativeError("No");
    reportNativeError("Done", "done");
    reportNativeError("Not saved", "failure");
    let cancelled = 0;
    showNativeInstruction("Click", () => { cancelled += 1; });
    (window as unknown as { layerlingCancelInstruction: () => void }).layerlingCancelInstruction();
    endNativeInstruction();
    expect(cancelled).toBe(1);
    expect(said).toEqual([
      { type: "error", kind: "error", message: "No" },
      { type: "error", kind: "done", message: "Done" },
      { type: "error", kind: "failure", message: "Not saved" },
      { type: "instruction", message: "Click" },
      { type: "instruction.end" },
    ]);
  });

  it("an icon tag of one says one tag", () => {
    expect((en as unknown as Record<string, string>)["iconTag.makeTagsOne"]).toBe("Make 1 tag");
  });

  it("the user-facing English says Multicolour (P36, P38); identifiers keep their spelling", () => {
    const text = en as unknown as Record<string, string>;
    expect(text["inspector.multicolor"]).toBe("Multicolour");
    expect(text["shortcuts.multicolor"]).toMatch(/^Multicolour /);
    expect(text["status.multicolorNeedsGroup"]).toMatch(/^Multicolour /);
  });
});
