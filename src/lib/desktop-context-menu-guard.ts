const TEXT_INPUT_TYPES = new Set([
  "text",
  "search",
  "url",
  "tel",
  "password",
  "email",
  "number",
  "",
]);

export function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) {
    return false;
  }
  if (target.closest("textarea")) {
    return true;
  }
  if (target.closest('[contenteditable="true"], [contenteditable=""]')) {
    return true;
  }
  if (target.closest(".cm-content, .cm-editor")) {
    return true;
  }
  const input = target.closest("input");
  if (!input) {
    return false;
  }
  const type = (input.getAttribute("type") ?? "").toLowerCase();
  return TEXT_INPUT_TYPES.has(type);
}

function isMediaOrLinkTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) {
    return false;
  }
  return Boolean(target.closest("img, video, audio, a"));
}

function selectionCoversTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Node)) {
    return false;
  }
  const selection = window.getSelection();
  if (!selection || selection.isCollapsed || selection.rangeCount === 0) {
    return false;
  }
  return selection.containsNode(target, true);
}

/**
 * Suppress unmanaged WebKitGTK / browser context menus on app chrome and media,
 * while keeping native Cut/Copy/Paste in editors and Copy on text selections.
 */
export function shouldSuppressBrowserContextMenu(event: Event): boolean {
  if (event.defaultPrevented) {
    return false;
  }
  if (isEditableTarget(event.target)) {
    return false;
  }
  if (!isMediaOrLinkTarget(event.target) && selectionCoversTarget(event.target)) {
    return false;
  }
  return true;
}

export function installDesktopContextMenuGuard(
  target: Document = document,
): () => void {
  const onContextMenu = (event: Event) => {
    if (shouldSuppressBrowserContextMenu(event)) {
      event.preventDefault();
    }
  };
  target.addEventListener("contextmenu", onContextMenu);
  return () => {
    target.removeEventListener("contextmenu", onContextMenu);
  };
}
