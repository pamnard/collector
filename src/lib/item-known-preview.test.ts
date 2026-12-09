import assert from "node:assert/strict";
import { describe, it, beforeEach } from "node:test";
import type { ItemFile } from "@collector/shared";
import {
  bindItemKnownPreviewVault,
  clearItemKnownPreview,
  forgetKnownItem,
  knownItemById,
  knownTitleById,
  rememberItems,
  rememberTitles,
} from "./item-known-preview.ts";

function sampleItem(overrides: Partial<ItemFile> = {}): ItemFile {
  return {
    id: "Inbox/a.md",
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
    folder_path: "Inbox",
    created_at: "t",
    updated_at: "t",
    content_revision: 1,
    word_count: 1,
    character_count: 1,
    tag_ids: [],
    ...overrides,
  };
}

describe("item-known-preview", () => {
  beforeEach(() => {
    clearItemKnownPreview();
    bindItemKnownPreviewVault(null);
  });

  it("remembers full items and titles", () => {
    const item = sampleItem();
    rememberItems([item]);
    assert.equal(knownItemById(item.id), item);
    assert.equal(knownTitleById(item.id), "Alpha");
  });

  it("remembers title-only entries without inventing an item", () => {
    rememberTitles([{ id: "Inbox/b.md", title: "Beta" }]);
    assert.equal(knownItemById("Inbox/b.md"), null);
    assert.equal(knownTitleById("Inbox/b.md"), "Beta");
  });

  it("rememberTitles overlays a stale ItemFile title until rememberItems", () => {
    rememberItems([sampleItem({ title: "Old" })]);
    rememberTitles([{ id: "Inbox/a.md", title: "Renamed" }]);
    assert.equal(knownTitleById("Inbox/a.md"), "Renamed");
    rememberItems([sampleItem({ title: "Fresh" })]);
    assert.equal(knownTitleById("Inbox/a.md"), "Fresh");
  });

  it("forgetKnownItem drops both maps", () => {
    rememberItems([sampleItem()]);
    forgetKnownItem("Inbox/a.md");
    assert.equal(knownItemById("Inbox/a.md"), null);
    assert.equal(knownTitleById("Inbox/a.md"), null);
  });

  it("clears when the active vault changes", () => {
    bindItemKnownPreviewVault("v1");
    rememberItems([sampleItem()]);
    bindItemKnownPreviewVault("v2");
    assert.equal(knownItemById("Inbox/a.md"), null);
  });
});
