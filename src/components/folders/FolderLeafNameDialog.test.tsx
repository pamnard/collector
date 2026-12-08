import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FolderLeafNameDialog } from "./FolderLeafNameDialog";

afterEach(() => {
  cleanup();
});

describe("FolderLeafNameDialog submit guard", () => {
  it("does not call onConfirm on Enter when busy", () => {
    const onConfirm = vi.fn();
    render(
      <FolderLeafNameDialog
        open
        busy
        title="Переименовать"
        description="Новое имя"
        confirmLabel="Сохранить"
        initialValue="Memes"
        onOpenChange={() => {}}
        onConfirm={onConfirm}
      />,
    );

    fireEvent.keyDown(screen.getByRole("textbox"), { key: "Enter" });
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it("does not call onConfirm on Enter when value is blank", () => {
    const onConfirm = vi.fn();
    render(
      <FolderLeafNameDialog
        open
        busy={false}
        title="Переименовать"
        description="Новое имя"
        confirmLabel="Сохранить"
        initialValue="   "
        onOpenChange={() => {}}
        onConfirm={onConfirm}
      />,
    );

    fireEvent.keyDown(screen.getByRole("textbox"), { key: "Enter" });
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it("calls onConfirm once for a single Enter when idle", () => {
    const onConfirm = vi.fn();
    render(
      <FolderLeafNameDialog
        open
        busy={false}
        title="Переименовать"
        description="Новое имя"
        confirmLabel="Сохранить"
        initialValue="Memes"
        onOpenChange={() => {}}
        onConfirm={onConfirm}
      />,
    );

    fireEvent.keyDown(screen.getByRole("textbox"), { key: "Enter" });
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(onConfirm).toHaveBeenCalledWith("Memes");
  });

  it("blocks a second Enter before busy flips from the parent", () => {
    const onConfirm = vi.fn();
    render(
      <FolderLeafNameDialog
        open
        busy={false}
        title="Переименовать"
        description="Новое имя"
        confirmLabel="Сохранить"
        initialValue="Memes"
        onOpenChange={() => {}}
        onConfirm={onConfirm}
      />,
    );

    const input = screen.getByRole("textbox");
    fireEvent.keyDown(input, { key: "Enter" });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });
});
