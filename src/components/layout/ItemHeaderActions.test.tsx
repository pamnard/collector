import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import {
  ItemHeaderActions,
  type ItemHeaderActionsModel,
} from "./ItemHeaderActions";

afterEach(() => {
  cleanup();
});

function actions(
  overrides: Partial<ItemHeaderActionsModel> = {},
): ItemHeaderActionsModel {
  return {
    mode: "view",
    isSaving: false,
    isDeleting: false,
    ready: false,
    onView: vi.fn(),
    onForm: vi.fn(),
    onSource: vi.fn(),
    onMove: vi.fn(),
    onRename: vi.fn(),
    onImport: vi.fn(),
    onExportPdf: vi.fn(),
    onLint: vi.fn(),
    onDelete: vi.fn(),
    importAvailable: false,
    onActionsMenuOpenChange: vi.fn(),
    ...overrides,
  };
}

describe("ItemHeaderActions", () => {
  it("renders disabled mode buttons without a pulse rectangle", () => {
    render(<ItemHeaderActions actions={actions({ ready: false })} />);
    expect(screen.getByRole("button", { name: "Просмотр" })).toBeDisabled();
    expect(
      screen.getByRole("button", { name: "Редактирование формы" }),
    ).toBeDisabled();
    expect(
      screen.getByRole("button", { name: "Исходный текст" }),
    ).toBeDisabled();
    expect(document.querySelector(".animate-pulse")).toBeNull();
    expect(document.querySelector(".w-32")).toBeNull();
  });

  it("enables buttons when ready", () => {
    render(<ItemHeaderActions actions={actions({ ready: true })} />);
    expect(screen.getByRole("button", { name: "Просмотр" })).not.toBeDisabled();
  });

  it("renders nothing when actions are null (off item route)", () => {
    const { container } = render(<ItemHeaderActions actions={null} />);
    expect(container.firstChild).toBeNull();
  });
});
