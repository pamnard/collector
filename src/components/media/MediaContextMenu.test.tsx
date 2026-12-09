import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AlertBusProvider } from "../alerts/AlertBusProvider";
import { MediaContextMenu } from "./MediaContextMenu";

const copyVaultImageToClipboard = vi.fn();
const saveVaultMediaFileAs = vi.fn();
const openVaultMediaInDefaultApp = vi.fn();
const revealVaultMediaInFileManager = vi.fn();

vi.mock("../../lib/desktop-media-actions", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../../lib/desktop-media-actions")>();
  return {
    ...actual,
    copyVaultImageToClipboard: (...args: unknown[]) =>
      copyVaultImageToClipboard(...args),
    saveVaultMediaFileAs: (...args: unknown[]) => saveVaultMediaFileAs(...args),
    openVaultMediaInDefaultApp: (...args: unknown[]) =>
      openVaultMediaInDefaultApp(...args),
    revealVaultMediaInFileManager: (...args: unknown[]) =>
      revealVaultMediaInFileManager(...args),
  };
});

vi.mock("@/components/ui/context-menu", () => {
  const React = require("react") as typeof import("react");
  return {
    ContextMenu: ({ children }: { children: React.ReactNode }) =>
      React.createElement("div", { "data-testid": "context-menu" }, children),
    ContextMenuTrigger: ({
      children,
      className,
    }: {
      children: React.ReactNode;
      className?: string;
    }) => React.createElement("div", { className }, children),
    ContextMenuContent: ({ children }: { children: React.ReactNode }) =>
      React.createElement("div", { role: "menu" }, children),
    ContextMenuItem: ({
      children,
      onClick,
    }: {
      children: React.ReactNode;
      onClick?: () => void;
    }) =>
      React.createElement(
        "button",
        { type: "button", role: "menuitem", onClick },
        children,
      ),
    ContextMenuSeparator: () => React.createElement("hr"),
  };
});

describe("MediaContextMenu", () => {
  afterEach(() => {
    cleanup();
  });

  beforeEach(() => {
    copyVaultImageToClipboard.mockReset();
    saveVaultMediaFileAs.mockReset();
    openVaultMediaInDefaultApp.mockReset();
    revealVaultMediaInFileManager.mockReset();
  });

  it("renders children without menu when sourcePath is missing", () => {
    render(
      <AlertBusProvider>
        <MediaContextMenu sourcePath={null} kind="image">
          <img alt="x" src="/x.png" />
        </MediaContextMenu>
      </AlertBusProvider>,
    );
    expect(screen.getByAltText("x")).toBeTruthy();
    expect(screen.queryByText("Копировать изображение")).toBeNull();
  });

  it("wires image actions to vault original path", () => {
    const { container } = render(
      <AlertBusProvider>
        <MediaContextMenu
          sourcePath="/vault/note.media/a.png"
          kind="image"
          filename="a.png"
        >
          <img alt="photo" src="http://127.0.0.1/media/derive?path=a" />
        </MediaContextMenu>
      </AlertBusProvider>,
    );
    const menu = within(container);

    fireEvent.click(menu.getByRole("menuitem", { name: /Копировать изображение/ }));
    expect(copyVaultImageToClipboard).toHaveBeenCalledWith(
      expect.anything(),
      "/vault/note.media/a.png",
    );

    fireEvent.click(menu.getByRole("menuitem", { name: /Сохранить как/ }));
    expect(saveVaultMediaFileAs).toHaveBeenCalledWith(
      expect.anything(),
      "/vault/note.media/a.png",
      "a.png",
    );

    fireEvent.click(
      menu.getByRole("menuitem", { name: /Открыть в программе по умолчанию/ }),
    );
    expect(openVaultMediaInDefaultApp).toHaveBeenCalledWith(
      expect.anything(),
      "/vault/note.media/a.png",
    );

    fireEvent.click(menu.getByRole("menuitem", { name: /Показать в папке/ }));
    expect(revealVaultMediaInFileManager).toHaveBeenCalledWith(
      expect.anything(),
      "/vault/note.media/a.png",
    );
  });

  it("omits copy-image for video", () => {
    const { container } = render(
      <AlertBusProvider>
        <MediaContextMenu sourcePath="/vault/v.mp4" kind="video" filename="v.mp4">
          <video data-testid="vid" src="/v.mp4" />
        </MediaContextMenu>
      </AlertBusProvider>,
    );
    const menu = within(container);

    expect(menu.queryByRole("menuitem", { name: /Копировать изображение/ })).toBeNull();
    expect(menu.getByRole("menuitem", { name: /Сохранить как/ })).toBeTruthy();
  });
});
