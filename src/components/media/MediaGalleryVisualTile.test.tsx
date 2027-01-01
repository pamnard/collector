import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { MediaWithPath } from "@collector/core";
import { AlertBusProvider } from "../alerts/AlertBusProvider";
import { MediaGalleryVisualTile } from "./MediaGalleryVisualTile";

describe("MediaGalleryVisualTile error containment (#1016)", () => {
  afterEach(() => {
    cleanup();
  });

  it("replaces broken <img> with fallback icon while keeping filename and delete action", () => {
    const onSetCover = vi.fn();
    const onRequestDelete = vi.fn();
    const file: MediaWithPath = {
      id: "00000000-0000-4000-8000-000000000099",
      item_id: "note.md",
      filename: "diagram.bmp",
      media_type: "image",
      created_at: "2026-01-01T00:00:00.000Z",
      absolute_path: "/vault/note.media/diagram.bmp",
    };

    const { container } = render(
      <AlertBusProvider>
        <MediaGalleryVisualTile
          file={file}
          coverSrc={null}
          coverBusy={false}
          onSetCover={onSetCover}
          onRequestDelete={onRequestDelete}
        />
      </AlertBusProvider>,
    );

    const img = container.querySelector("img");
    expect(img).not.toBeNull();

    fireEvent.error(img!);

    expect(container.querySelector("img")).toBeNull();
    expect(screen.getByText("diagram.bmp")).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole("button", { name: "Удалить diagram.bmp" }),
    );
    expect(onRequestDelete).toHaveBeenCalledWith(file);
  });
});
