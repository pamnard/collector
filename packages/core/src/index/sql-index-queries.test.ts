/**
 * BetterSqlite index query seams (#887): nav filters, sort/COLLATE, FTS pagination,
 * folder-exact FTS, FTS + item_tags JOIN. Do not cover these on MemorySql alone.
 */
import { describe, expect, it } from "vitest";
import { buildFtsMatchQuery } from "../search/fts-query.js";
import { seedTagFromDocumentWritePath } from "../testing/seed-tag.js";
import { createId } from "../util/ids.js";
import { upsertItem } from "../vault/item-operations.js";
import {
  LIST_TAGS_WITH_COUNTS_SQL,
} from "./sql-index-queries.js";
import {
  createSqlIndexTestSuite,
  noteItemFields,
} from "./sql-index-test-harness.js";

describe("listItemIdsByNavFilter", () => {
  const suite = createSqlIndexTestSuite();
  suite.registerCleanup();

  it("returns ids for all items under the all filter", async () => {
    const { index, ctx, vault } = await suite.openVaultIndex(
      "collector-nav-filter-",
    );
    const { meta, path } = vault;

    const firstId = `${createId()}.md`;
    const secondId = `${createId()}.md`;
    const timestamp = new Date().toISOString();

    for (const id of [firstId, secondId]) {
      await upsertItem(ctx, path, meta.id, {
        item: noteItemFields(meta.id, id, {
          created_at: timestamp,
          updated_at: timestamp,
        }),
      });
    }

    expect(
      (await index.listItemIdsByNavFilter(meta.id, "all")).sort(),
    ).toEqual([firstId, secondId].sort());
  });

  it("FTS MATCH + item_tags JOIN keeps only tagged hits (#887)", async () => {
    const { index, ctx, vault } = await suite.openVaultIndex(
      "collector-fts-tag-join-",
    );
    const { meta, path } = vault;
    const tag = await seedTagFromDocumentWritePath(ctx, path, meta.id, "fts-join");
    const sharedToken = "FtsTagJoinToken887";
    const timestamp = new Date().toISOString();
    const taggedId = `${createId()}.md`;
    const untaggedId = `${createId()}.md`;

    await upsertItem(ctx, path, meta.id, {
      item: noteItemFields(meta.id, taggedId, {
        title: "Tagged hit",
        tag_ids: [tag.id],
        created_at: timestamp,
        updated_at: timestamp,
      }),
      content: sharedToken,
    });
    await upsertItem(ctx, path, meta.id, {
      item: noteItemFields(meta.id, untaggedId, {
        title: "Untagged hit",
        created_at: timestamp,
        updated_at: timestamp,
      }),
      content: sharedToken,
    });

    const ftsQuery = buildFtsMatchQuery(sharedToken);
    expect(ftsQuery).not.toBeNull();
    const tagFilter = { type: "tag" as const, tagId: tag.id };

    expect(
      (await index.searchItemIds(meta.id, ftsQuery!, "all")).sort(),
    ).toEqual([taggedId, untaggedId].sort());
    expect(await index.searchItemIds(meta.id, ftsQuery!, tagFilter)).toEqual([
      taggedId,
    ]);
    expect(await index.countSearchItemIds(meta.id, ftsQuery!, tagFilter)).toBe(
      1,
    );
    expect(await index.listItemIdsByNavFilter(meta.id, tagFilter)).toEqual([
      taggedId,
    ]);
    expect(await index.countItemIdsByNavFilter(meta.id, tagFilter)).toBe(1);
  });

  it("folder nav filter lists only direct items, not nested descendants", async () => {
    const { index, ctx, vault } = await suite.openVaultIndex(
      "collector-nav-folder-exact-",
      "collector-nav-folder-exact.db",
    );
    const { meta, path } = vault;

    const parentId = `Parent/${createId()}.md`;
    const childId = `Parent/Child/${createId()}.md`;
    const timestamp = new Date().toISOString();
    const sharedToken = "ExactFolderToken";

    await upsertItem(ctx, path, meta.id, {
      item: noteItemFields(meta.id, parentId, {
        title: "Parent note",
        folder_path: "Parent",
        created_at: timestamp,
        updated_at: timestamp,
      }),
      content: sharedToken,
    });
    await upsertItem(ctx, path, meta.id, {
      item: noteItemFields(meta.id, childId, {
        title: "Child note",
        folder_path: "Parent/Child",
        created_at: timestamp,
        updated_at: timestamp,
      }),
      content: sharedToken,
    });

    const folderFilter = { type: "folder" as const, folderPath: "Parent" };

    expect(await index.listItemIdsByNavFilter(meta.id, folderFilter)).toEqual([
      parentId,
    ]);
    expect(await index.countItemIdsByNavFilter(meta.id, folderFilter)).toBe(1);

    const ftsQuery = buildFtsMatchQuery(sharedToken);
    expect(ftsQuery).not.toBeNull();
    expect(await index.searchItemIds(meta.id, ftsQuery!, folderFilter)).toEqual([
      parentId,
    ]);
    expect(await index.countSearchItemIds(meta.id, ftsQuery!, folderFilter)).toBe(
      1,
    );

    expect(await index.listItemIdsByFolderPrefix(meta.id, "Parent")).toEqual(
      expect.arrayContaining([parentId, childId]),
    );
    expect(
      (await index.listItemIdsByFolderPrefix(meta.id, "Parent")).length,
    ).toBe(2);

  });
});

describe("listItemIdsByNavFilter sort", () => {
  const suite = createSqlIndexTestSuite();
  suite.registerCleanup();

  it("orders by title and created_at and rejects unknown keys", async () => {
    const { index, ctx, vault } = await suite.openVaultIndex(
      "collector-nav-sort-",
      "collector-nav-sort.db",
    );
    const { meta, path } = vault;

    const older = "2020-01-01T00:00:00.000Z";
    const newer = "2021-01-01T00:00:00.000Z";
    const bananaId = `${createId()}.md`;
    const appleId = `${createId()}.md`;

    await upsertItem(ctx, path, meta.id, {
      item: noteItemFields(meta.id, bananaId, {
        title: "Banana",
        created_at: newer,
        updated_at: newer,
      }),
    });
    await upsertItem(ctx, path, meta.id, {
      item: noteItemFields(meta.id, appleId, {
        title: "Apple",
        content_type: "bookmark",
        created_at: older,
        updated_at: older,
      }),
    });

    expect(await index.listItemIdsByNavFilter(meta.id, "all")).toEqual([
      bananaId,
      appleId,
    ]);
    expect(
      await index.listItemIdsByNavFilter(meta.id, "all", {
        sort: { key: "created_at", dir: "asc" },
      }),
    ).toEqual([appleId, bananaId]);
    expect(
      await index.listItemIdsByNavFilter(meta.id, "all", {
        sort: { key: "title", dir: "asc" },
      }),
    ).toEqual([appleId, bananaId]);
    expect(
      await index.listItemIdsByNavFilter(meta.id, "all", {
        sort: { key: "title", dir: "desc" },
      }),
    ).toEqual([bananaId, appleId]);
    expect(
      await index.listItemIdsByNavFilter(meta.id, "all", {
        sort: { key: "content_type", dir: "asc" },
      }),
    ).toEqual([appleId, bananaId]);

    const page = await index.listItemIdsByNavFilter(meta.id, "all", {
      limit: 1,
      offset: 0,
      sort: { key: "title", dir: "asc" },
    });
    const page2 = await index.listItemIdsByNavFilter(meta.id, "all", {
      limit: 1,
      offset: 1,
      sort: { key: "title", dir: "asc" },
    });
    expect([...page, ...page2]).toEqual([appleId, bananaId]);

    await expect(
      index.listItemIdsByNavFilter(meta.id, "all", {
        sort: { key: "nope", dir: "asc" },
      }),
    ).rejects.toThrow(/Unsupported item id sort key/);

  });
});

describe("dashboard item id pagination", () => {
  const suite = createSqlIndexTestSuite();
  suite.registerCleanup();

  it("paginates nav filter ids and returns total count", async () => {
    const { index, ctx, vault } = await suite.openVaultIndex(
      "collector-nav-page-",
      "collector-nav-page.db",
    );
    const { meta, path } = vault;
    const timestamp = new Date().toISOString();
    const ids: string[] = [];

    for (let i = 0; i < 5; i += 1) {
      const id = `${createId()}.md`;
      ids.push(id);
      await upsertItem(ctx, path, meta.id, {
        item: noteItemFields(meta.id, id, {
          title: `Item ${i}`,
          created_at: new Date(Date.now() + i).toISOString(),
          updated_at: timestamp,
        }),
      });
    }

    expect(await index.countItemIdsByNavFilter(meta.id, "all")).toBe(5);
    expect(
      await index.listItemIdsByNavFilter(meta.id, "all", { limit: 2, offset: 0 }),
    ).toHaveLength(2);
    expect(
      await index.listItemIdsByNavFilter(meta.id, "all", { limit: 2, offset: 2 }),
    ).toHaveLength(2);
    expect(
      await index.listItemIdsByNavFilter(meta.id, "all", { limit: 2, offset: 4 }),
    ).toHaveLength(1);
  });

  it("paginates FTS search ids and returns total count", async () => {
    const { index, ctx, vault } = await suite.openVaultIndex(
      "collector-search-page-",
    );
    const { meta } = vault;
    const timestamp = new Date().toISOString();

    for (const title of ["alpha one", "alpha two", "beta three"]) {
      const id = createId();
      const item = noteItemFields(meta.id, id, {
        title,
        created_at: timestamp,
        updated_at: timestamp,
      });
      await index.upsertItemMetadata({ item, fileMtimeMs: 1 }, meta.id);
      await index.upsertItemContent({
        itemId: id,
        title,
        description: "",
        content: title,
        hasContentFile: true,
        sourceRef: null,
      });
    }

    const ftsQuery = "alpha";
    expect(await index.countSearchItemIds(meta.id, ftsQuery, "all")).toBe(2);
    expect(
      await index.searchItemIds(meta.id, ftsQuery, "all", { limit: 1, offset: 0 }),
    ).toHaveLength(1);
    expect(
      await index.searchItemIds(meta.id, ftsQuery, "all", { limit: 1, offset: 1 }),
    ).toHaveLength(1);
  });
});

describe("getAdjacentItems", () => {
  const suite = createSqlIndexTestSuite();
  suite.registerCleanup();

  it("returns exact-folder chronological neighbors with id tie-break", async () => {
    const { index, ctx, vault } = await suite.openVaultIndex(
      "collector-adjacent-",
      "collector-adjacent.db",
    );
    const { meta, path } = vault;

    const t1 = "2020-01-01T00:00:00.000Z";
    const t2 = "2020-06-01T00:00:00.000Z";
    const t3 = "2021-01-01T00:00:00.000Z";

    const olderId = "notes/11111111-1111-4111-8111-111111111111.md";
    const middleId = "notes/22222222-2222-4222-8222-222222222222.md";
    const newerId = "notes/33333333-3333-4333-8333-333333333333.md";
    const nestedId = "notes/sub/44444444-4444-4444-8444-444444444444.md";

    for (const [id, title, created_at, folder_path] of [
      [olderId, "Older", t1, "notes"],
      [middleId, "Middle", t2, "notes"],
      [newerId, "Newer", t3, "notes"],
      [nestedId, "Nested", t2, "notes/sub"],
    ] as const) {
      await upsertItem(ctx, path, meta.id, {
        item: noteItemFields(meta.id, id, {
          title,
          folder_path,
          created_at,
          updated_at: created_at,
        }),
      });
    }

    const middle = await index.getAdjacentItems(meta.id, {
      id: middleId,
      folder_path: "notes",
      created_at: t2,
    });
    expect(middle).toEqual({
      prev: { id: olderId, title: "Older" },
      next: { id: newerId, title: "Newer" },
    });

    const first = await index.getAdjacentItems(meta.id, {
      id: olderId,
      folder_path: "notes",
      created_at: t1,
    });
    expect(first).toEqual({
      prev: null,
      next: { id: middleId, title: "Middle" },
    });

    const last = await index.getAdjacentItems(meta.id, {
      id: newerId,
      folder_path: "notes",
      created_at: t3,
    });
    expect(last).toEqual({
      prev: { id: middleId, title: "Middle" },
      next: null,
    });

    const nested = await index.getAdjacentItems(meta.id, {
      id: nestedId,
      folder_path: "notes/sub",
      created_at: t2,
    });
    expect(nested).toEqual({ prev: null, next: null });
  });
});

describe("listTagsWithCounts query plan", () => {
  const suite = createSqlIndexTestSuite();
  suite.registerCleanup();

  it("aggregates from item_tags before joining tags (no tags×items Cartesian)", async () => {
    const { db, vault } = await suite.openVaultIndex("collector-tags-plan-");
    const vaultId = vault.meta.id;
    const planRows = await db.select<{ detail: string }>(
      `EXPLAIN QUERY PLAN ${LIST_TAGS_WITH_COUNTS_SQL}`,
      [vaultId, vaultId],
    );
    const planText = planRows.map((row) => row.detail).join("\n");
    // Cartesian plan probes item_tags by (item_id, tag_id) after scanning vault items.
    expect(planText).not.toMatch(/item_id=\? AND tag_id=\?/i);
    expect(planText).toMatch(/CO-ROUTINE c|item_tags|sqlite_autoindex_item_tags/i);
  });
});
