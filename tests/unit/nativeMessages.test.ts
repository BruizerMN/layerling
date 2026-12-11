// @vitest-environment jsdom
/*
 * Package C: the native app shows the editor's messages as banners, so the page says what kind each is. A result and a refusal must not look alike.
 */
import { afterEach, describe, expect, it } from "vitest";
import { noticeIsDone, noticeIsError, noteNoticeText, NOTICE_DONE_KEYS } from "@/lib/noticeKind";
import { NOTICE_ERROR_KEYS, NOTICE_INFO_KEYS } from "@/lib/noticeClasses";
import { endNativeInstruction, reportNativeError, showNativeInstruction } from "@/lib/host/nativeErrors";
import { MESSAGES_EN as en } from "@/lib/messages.en";

const said: unknown[] = [];
const listen = () => { said.length = 0; (window as unknown as { webkit: unknown }).webkit = { messageHandlers: { layerlingErrors: { postMessage: (m: unknown) => said.push(m) } } }; };
afterEach(() => { delete (window as unknown as { webkit?: unknown }).webkit; });

describe("native messages", () => {
  it("results are shown (never suppressed) and marked as done; refusals are not", () => {
    for (const key of NOTICE_DONE_KEYS) {
      expect(NOTICE_ERROR_KEYS).not.toContain(key);
      expect(NOTICE_INFO_KEYS).not.toContain(key);
    }
    noteNoticeText("status.iconReplaced", "Icon replaced by \"star\"");
    expect(noticeIsError("Icon replaced by \"star\"")).toBe(true);
    expect(noticeIsDone("Icon replaced by \"star\"")).toBe(true);
    noteNoticeText("status.contextProtected", "That is outside the group being edited, so it stays as it is");
    expect(noticeIsDone("That is outside the group being edited, so it stays as it is")).toBe(false);
  });

  it("sends the kind with the message, and the instruction with its cancel", () => {
    expect(reportNativeError("x")).toBe(false);
    listen();
    reportNativeError("No");
    reportNativeError("Done", "done");
    let cancelled = 0;
    showNativeInstruction("Click", () => { cancelled += 1; });
    (window as unknown as { layerlingCancelInstruction: () => void }).layerlingCancelInstruction();
    endNativeInstruction();
    expect(cancelled).toBe(1);
    expect(said).toEqual([
      { type: "error", kind: "error", message: "No" },
      { type: "error", kind: "done", message: "Done" },
      { type: "instruction", message: "Click" },
      { type: "instruction.end" },
    ]);
  });

  it("an icon tag of one says one tag", () => {
    expect((en as unknown as Record<string, string>)["iconTag.makeTagsOne"]).toBe("Make 1 tag");
  });
});
