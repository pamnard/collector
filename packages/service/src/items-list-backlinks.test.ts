import { beforeEach, describe, expect, it, vi } from "vitest";
import { createItemsCrud } from "./items-crud.js";

describe("listItemBacklinks (#410)", () => {
  it("returns sources from item_edges without scanning FTS bodies", async () => {
    const listItemBacklinkSourcesFromEdges = vi.fn(async () => [
      { id: "Notes/a.md", title: "Note A" },
    ]);
    const listItemFtsBodies = vi.fn(async () => {
      throw new Error("FTS bodies must not be loaded for backlinks");
    });

    const crud = createItemsCrud(
      {
        resolveActiveVault: async () => ({
          path: "/vault",
          vault: { id: "vault-1" },
        }),
        getContext: () => ({ fs: {}, index: {} }),
        getIndex: () => ({
          listItemBacklinkSourcesFromEdges,
          listItemFtsBodies,
        }),
        normalizeMarkdown: (raw: string) => ({ text: raw, changed: false }),
      } as never,
      () => "n",
    );

    const first = await crud.listItemBacklinks("Inbox/target.md");
    expect(first).toEqual([{ id: "Notes/a.md", title: "Note A" }]);
    expect(listItemBacklinkSourcesFromEdges).toHaveBeenCalledWith(
      "Inbox/target.md",
    );
    expect(listItemFtsBodies).not.toHaveBeenCalled();
  });
});
