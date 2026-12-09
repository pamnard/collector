import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { ItemHeaderBreadcrumbs } from "./ItemHeaderBreadcrumbs";
import type { ItemChromeBreadcrumbState } from "./item-chrome/types";

afterEach(() => {
  cleanup();
});

function readyState(
  overrides: Partial<ItemChromeBreadcrumbState> = {},
): ItemChromeBreadcrumbState {
  return {
    folderPath: "Inbox",
    title: "Note",
    idCopyFeedback: null,
    copyReady: true,
    onCopyId: () => {},
    ...overrides,
  };
}

describe("ItemHeaderBreadcrumbs", () => {
  it("renders folder and copy without a full-bar skeleton when title is known", () => {
    render(
      <ItemHeaderBreadcrumbs
        state={readyState()}
        onFolderSelect={vi.fn()}
      />,
    );
    expect(screen.getByRole("navigation", { name: "Путь" })).toBeTruthy();
    expect(screen.getByText("Inbox")).toBeTruthy();
    expect(screen.getByText("Note")).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Скопировать id заметки" }),
    ).toBeTruthy();
    expect(document.querySelectorAll(".animate-pulse").length).toBe(0);
  });

  it("pulses only the title slot when title is pending", () => {
    render(
      <ItemHeaderBreadcrumbs
        state={readyState({ title: null })}
        onFolderSelect={vi.fn()}
      />,
    );
    expect(screen.getByText("Inbox")).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Скопировать id заметки" }),
    ).toBeTruthy();
    const pulses = document.querySelectorAll(".animate-pulse");
    expect(pulses.length).toBe(1);
  });

  it("does not render a full skeleton bar when state is null", () => {
    const { container } = render(
      <ItemHeaderBreadcrumbs state={null} onFolderSelect={vi.fn()} />,
    );
    expect(container.querySelector(".animate-pulse")).toBeNull();
    expect(screen.queryByRole("navigation", { name: "Путь" })).toBeNull();
  });
});
