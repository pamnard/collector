import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ItemFile } from "@collector/shared";
import { AlertBusProvider } from "../alerts/AlertBusProvider";
import { ItemDetailHero } from "./ItemDetailHero";

const resolveItemHeroMedia = vi.fn();

vi.mock("../../services/collector-client", () => ({
  getUiSession: () => ({
    thumbnails: {
      resolveItemHeroMedia: (...args: unknown[]) =>
        resolveItemHeroMedia(...args),
    },
  }),
}));

const sampleItem: ItemFile = {
  id: "note.md",
  vault_id: "00000000-0000-4000-8000-000000000001",
  title: "Sample",
  description: "",
  content_type: "note",
  source_type: "manual",
  metadata: {},
  properties: {},
  tag_ids: [],
  collection_ids: [],
  folder_path: "",
  content_revision: 1,
  word_count: 0,
  character_count: 0,
  created_at: "2026-01-01T00:00:00.000Z",
  updated_at: "2026-01-01T00:00:00.000Z",
};

describe("ItemDetailHero error containment (#1016)", () => {
  beforeEach(() => {
    resolveItemHeroMedia.mockReset();
  });

  afterEach(() => {
    cleanup();
  });

  it("collapses image hero cleanly when derived <img> fails to load", async () => {
    resolveItemHeroMedia.mockResolvedValue({
      kind: "image",
      filePath: "/vault/note.media/broken.svg",
      displayPath: "/vault/note.media/broken.svg",
    });

    const { container } = render(
      <AlertBusProvider>
        <ItemDetailHero item={sampleItem} />
      </AlertBusProvider>,
    );

    const img = await waitFor(() => {
      const found = container.querySelector("img");
      expect(found).not.toBeNull();
      return found!;
    });

    fireEvent.error(img);

    await waitFor(() => {
      expect(container.querySelector("img")).toBeNull();
    });
    expect(container.firstChild).toBeNull();
  });

  it("keeps video play button when video poster <img> fails to load", async () => {
    const onPlay = vi.fn();
    resolveItemHeroMedia.mockResolvedValue({
      kind: "video",
      filePath: "/vault/note.media/clip.mp4",
      displayPath: "/vault/note.media/broken-poster.webp",
    });

    const { container } = render(
      <AlertBusProvider>
        <ItemDetailHero item={sampleItem} onPlayLocalVideo={onPlay} />
      </AlertBusProvider>,
    );

    const img = await waitFor(() => {
      const found = container.querySelector("img");
      expect(found).not.toBeNull();
      return found!;
    });

    fireEvent.error(img);

    await waitFor(() => {
      expect(container.querySelector("img")).toBeNull();
    });
    const playBtn = screen.getByRole("button", { name: "Смотреть видео" });
    fireEvent.click(playBtn);
    expect(onPlay).toHaveBeenCalledTimes(1);
  });
});
