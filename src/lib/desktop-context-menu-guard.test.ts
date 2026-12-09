import { describe, expect, it, vi } from "vitest";
import { shouldSuppressBrowserContextMenu } from "./desktop-context-menu-guard";

function makeEvent(target: EventTarget | null, defaultPrevented = false): Event {
  return {
    target,
    defaultPrevented,
    preventDefault: vi.fn(),
  } as unknown as Event;
}

describe("shouldSuppressBrowserContextMenu", () => {
  it("does nothing when default is already prevented", () => {
    const target = document.createElement("div");
    expect(shouldSuppressBrowserContextMenu(makeEvent(target, true))).toBe(false);
  });

  it("keeps native menu in text inputs and textarea", () => {
    const input = document.createElement("input");
    input.type = "text";
    expect(shouldSuppressBrowserContextMenu(makeEvent(input))).toBe(false);

    const textarea = document.createElement("textarea");
    expect(shouldSuppressBrowserContextMenu(makeEvent(textarea))).toBe(false);
  });

  it("keeps native menu in contenteditable and CodeMirror", () => {
    const editable = document.createElement("div");
    editable.setAttribute("contenteditable", "true");
    expect(shouldSuppressBrowserContextMenu(makeEvent(editable))).toBe(false);

    const cm = document.createElement("div");
    cm.className = "cm-content";
    const child = document.createElement("span");
    cm.appendChild(child);
    expect(shouldSuppressBrowserContextMenu(makeEvent(child))).toBe(false);
  });

  it("suppresses browser menu on chrome and media", () => {
    const chrome = document.createElement("div");
    expect(shouldSuppressBrowserContextMenu(makeEvent(chrome))).toBe(true);

    const img = document.createElement("img");
    expect(shouldSuppressBrowserContextMenu(makeEvent(img))).toBe(true);

    const link = document.createElement("a");
    link.href = "https://example.com";
    expect(shouldSuppressBrowserContextMenu(makeEvent(link))).toBe(true);
  });

  it("keeps native menu for active text selection outside media/links", () => {
    const prose = document.createElement("p");
    prose.textContent = "hello world";
    document.body.appendChild(prose);
    const range = document.createRange();
    range.selectNodeContents(prose);
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);

    expect(shouldSuppressBrowserContextMenu(makeEvent(prose.firstChild))).toBe(
      false,
    );

    selection?.removeAllRanges();
    prose.remove();
  });
});
