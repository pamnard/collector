import { describe, expect, it, vi, beforeEach } from "vitest";
import type { ItemFile } from "@collector/shared";

const getItemById = vi.fn();
const listTags = vi.fn();

vi.mock("../../services/collector-client", () => ({
  getCollectorService: () => ({
    items: { getItemById },
    tags: { listTags },
  }),
}));

import { reloadItemDetail } from "./item-detail-load";

function sampleItem(overrides: Partial<ItemFile> = {}): ItemFile {
  return {
    id: "notes/a.md",
    vault_id: "v1",
    title: "Alpha",
    description: "",
    url: null,
    content_type: "note",
    source_type: "manual",
    source_id: null,
    metadata: {},
    properties: {},
    thumbnail_path: null,
    has_content_file: true,
    sort_order: 0,
    folder_path: "notes",
    created_at: "t",
    updated_at: "t",
    content_revision: 1,
    word_count: 1,
    character_count: 1,
    tag_ids: ["tag-1"],
    ...overrides,
  };
}

describe("reloadItemDetail", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("sets item and content before tag catalog resolves", async () => {
    const loaded = sampleItem();
    let resolveTags!: (tags: Array<{ id: string; name: string }>) => void;
    listTags.mockReturnValue(
      new Promise((resolve) => {
        resolveTags = resolve;
      }),
    );
    getItemById.mockResolvedValue({ item: loaded, content: "body" });

    const setItem = vi.fn();
    const setContent = vi.fn();
    const setItemTagNames = vi.fn();
    const setFormValues = vi.fn();

    const pending = reloadItemDetail({
      itemId: loaded.id,
      setItem,
      setContent,
      setItemTagNames,
      setFormValues,
    });

    await Promise.resolve();
    expect(setItem).toHaveBeenCalledWith(loaded);
    expect(setContent).toHaveBeenCalledWith("body");
    expect(setItemTagNames).not.toHaveBeenCalled();
    expect(setFormValues).toHaveBeenCalledTimes(1);
    const earlyForm = setFormValues.mock.calls[0]![0] as (
      prev: { tags: string[] } | null,
    ) => { tags: string[] };
    expect(earlyForm({ tags: ["Prior"] })).toEqual(
      expect.objectContaining({ tags: ["Prior"] }),
    );

    resolveTags([{ id: "tag-1", name: "AlphaTag" }]);
    await pending;
    expect(setItemTagNames).toHaveBeenCalledWith(["AlphaTag"]);
    expect(setFormValues).toHaveBeenLastCalledWith(
      expect.objectContaining({ tags: ["AlphaTag"] }),
    );
  });

  it("skips tag state writes when isStale becomes true", async () => {
    const loaded = sampleItem();
    let resolveTags!: (tags: Array<{ id: string; name: string }>) => void;
    listTags.mockReturnValue(
      new Promise((resolve) => {
        resolveTags = resolve;
      }),
    );
    getItemById.mockResolvedValue({ item: loaded, content: "body" });

    const setItem = vi.fn();
    const setContent = vi.fn();
    const setItemTagNames = vi.fn();
    const setFormValues = vi.fn();
    let stale = false;

    const pending = reloadItemDetail({
      itemId: loaded.id,
      setItem,
      setContent,
      setItemTagNames,
      setFormValues,
      isStale: () => stale,
    });

    await Promise.resolve();
    expect(setItem).toHaveBeenCalled();
    stale = true;
    resolveTags([{ id: "tag-1", name: "AlphaTag" }]);
    await pending;
    expect(setItemTagNames).not.toHaveBeenCalled();
  });
});
