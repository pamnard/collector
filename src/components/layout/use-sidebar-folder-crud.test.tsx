import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import type { FolderTreeNode } from "@collector/core";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AlertBusProvider } from "../alerts/AlertBusProvider";
import {
  folderTreeContainsPath,
  useSidebarFolderCrud,
} from "./use-sidebar-folder-crud";

const confirmRenameFolder = vi.fn();
const confirmCreateChildFolder = vi.fn();
const confirmMoveFolder = vi.fn();
const confirmDeleteFolder = vi.fn();
const copyFolderPathToClipboard = vi.fn();

vi.mock("./sidebar-folder-crud-ops", () => ({
  confirmRenameFolder: (...args: unknown[]) => confirmRenameFolder(...args),
  confirmCreateChildFolder: (...args: unknown[]) =>
    confirmCreateChildFolder(...args),
  confirmMoveFolder: (...args: unknown[]) => confirmMoveFolder(...args),
  confirmDeleteFolder: (...args: unknown[]) => confirmDeleteFolder(...args),
  copyFolderPathToClipboard: (...args: unknown[]) =>
    copyFolderPathToClipboard(...args),
}));

function deferred<T>(): {
  promise: Promise<T>;
  resolve: (value: T) => void;
} {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((next) => {
    resolve = next;
  });
  return { promise, resolve };
}

function folder(path: string, children: FolderTreeNode[] = []): FolderTreeNode {
  const name = path.includes("/") ? path.slice(path.lastIndexOf("/") + 1) : path;
  return {
    path,
    name,
    item_count: 0,
    children,
  };
}

afterEach(() => {
  cleanup();
  confirmRenameFolder.mockReset();
  confirmCreateChildFolder.mockReset();
  confirmMoveFolder.mockReset();
  confirmDeleteFolder.mockReset();
  copyFolderPathToClipboard.mockReset();
});

describe("folderTreeContainsPath", () => {
  it("finds nested paths", () => {
    const tree = [folder("Root", [folder("Root/Child")])];
    expect(folderTreeContainsPath(tree, "Root")).toBe(true);
    expect(folderTreeContainsPath(tree, "Root/Child")).toBe(true);
    expect(folderTreeContainsPath(tree, "Missing")).toBe(false);
  });
});

describe("useSidebarFolderCrud", () => {
  it("ignores a second rename submit while the first is in flight", async () => {
    const gate = deferred<string>();
    confirmRenameFolder.mockReturnValueOnce(gate.promise);

    const { result } = renderHook(
      () =>
        useSidebarFolderCrud({
          activeFilter: { type: "all" },
          onSelect: () => {},
          openCreate: () => {},
          folderTree: [folder("Мемы")],
        }),
      {
        wrapper: ({ children }) => (
          <AlertBusProvider>{children}</AlertBusProvider>
        ),
      },
    );

    act(() => {
      result.current.handleFolderAction("rename", "Мемы");
    });

    let first!: Promise<void>;
    let second!: Promise<void>;
    act(() => {
      first = result.current.handleConfirmRename("Мемы", "Memes");
      second = result.current.handleConfirmRename("Мемы", "Memes");
    });

    await act(async () => {
      gate.resolve("Memes");
      await Promise.all([first, second]);
    });

    expect(confirmRenameFolder).toHaveBeenCalledTimes(1);
    expect(result.current.leafDialog).toBeNull();
    expect(result.current.leafBusy).toBe(false);
  });

  it("closes a stale rename dialog when the path leaves the tree", async () => {
    const { result, rerender } = renderHook(
      ({ folderTree }: { folderTree: FolderTreeNode[] }) =>
        useSidebarFolderCrud({
          activeFilter: { type: "all" },
          onSelect: () => {},
          openCreate: () => {},
          folderTree,
        }),
      {
        initialProps: { folderTree: [folder("Мемы")] },
        wrapper: ({ children }) => (
          <AlertBusProvider>{children}</AlertBusProvider>
        ),
      },
    );

    act(() => {
      result.current.handleFolderAction("rename", "Мемы");
    });
    expect(result.current.leafDialog).toEqual({
      kind: "rename",
      path: "Мемы",
    });

    rerender({ folderTree: [folder("Memes")] });

    await waitFor(() => {
      expect(result.current.leafDialog).toBeNull();
    });
  });

  it("keeps the dialog open when the path is still in the tree", async () => {
    const { result, rerender } = renderHook(
      ({ folderTree }: { folderTree: FolderTreeNode[] }) =>
        useSidebarFolderCrud({
          activeFilter: { type: "all" },
          onSelect: () => {},
          openCreate: () => {},
          folderTree,
        }),
      {
        initialProps: { folderTree: [folder("Мемы")] },
        wrapper: ({ children }) => (
          <AlertBusProvider>{children}</AlertBusProvider>
        ),
      },
    );

    act(() => {
      result.current.handleFolderAction("rename", "Мемы");
    });

    rerender({ folderTree: [folder("Мемы"), folder("Other")] });

    await act(async () => {
      await Promise.resolve();
    });

    expect(result.current.leafDialog).toEqual({
      kind: "rename",
      path: "Мемы",
    });
  });
});
