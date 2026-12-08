import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ItemRenameDialog } from "./ItemRenameDialog";

afterEach(() => {
  cleanup();
});

describe("ItemRenameDialog submit guard", () => {
  it("blocks a second Enter before busy flips from the parent", () => {
    const onConfirm = vi.fn();
    render(
      <ItemRenameDialog
        open
        busy={false}
        currentTitle="Note"
        onOpenChange={() => {}}
        onConfirm={onConfirm}
      />,
    );

    const input = screen.getByRole("textbox");
    fireEvent.keyDown(input, { key: "Enter" });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(onConfirm).toHaveBeenCalledWith("Note");
  });

  it("does not call onConfirm when busy", () => {
    const onConfirm = vi.fn();
    render(
      <ItemRenameDialog
        open
        busy
        currentTitle="Note"
        onOpenChange={() => {}}
        onConfirm={onConfirm}
      />,
    );

    fireEvent.keyDown(screen.getByRole("textbox"), { key: "Enter" });
    expect(onConfirm).not.toHaveBeenCalled();
  });
});
