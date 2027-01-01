import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { NodeFileSystemAdapter } from "../adapters/node-fs.js";
import { SqlVaultIndexStore } from "../index/sql-index.js";
import { MemorySqlAdapter } from "../testing/memory-sql.js";
import { DISK_ITEM_READ_CONCURRENCY } from "../util/concurrency.js";
import { createId } from "../util/ids.js";
import { createVault } from "./vault-operations.js";
import { upsertItem } from "./item-operations.js";
import { itemCoverPath, itemCoverSizePath } from "./paths.js";
import { listMediaFiles } from "./media-io.js";
import {
  extractMarkdownRemoteImageRefs,
  isRemoteMediaUrl,
  localizeRemoteDisplayAssets,
  rewriteMarkdownRemoteImageUrls,
} from "./remote-display-assets.js";
import { youtubeTeaserDownloadUrl } from "./youtube-video-id.js";
import { readItemRawMarkdown } from "./item-io.js";
import { serializeDocumentMarkdown } from "./frontmatter.js";

describe("remote display asset helpers (#739)", () => {
  it("classifies media URLs by extension and Reddit CDN", () => {
    expect(
      isRemoteMediaUrl(
        "https://preview.redd.it/4p686rvjmlgh1.png?width=914&amp;format=png",
      ),
    ).toBe(true);
    expect(isRemoteMediaUrl("https://i.redd.it/abc123")).toBe(true);
    expect(isRemoteMediaUrl("https://cdn.example/shot.webp")).toBe(true);
    expect(isRemoteMediaUrl("https://cdn.example/clip.mp4")).toBe(true);
    expect(
      isRemoteMediaUrl(
        "https://www.reddit.com/r/ObsidianMD/comments/1vbxnmo/title/",
      ),
    ).toBe(false);
    expect(isRemoteMediaUrl("https://github.com/ElsaTam/obsidian-extended-graph")).toBe(
      false,
    );
    expect(isRemoteMediaUrl("https://v.redd.it/abc123")).toBe(false);
  });

  it("extracts remote markdown images and skips code", () => {
    const body = [
      "Intro",
      "",
      "![a](https://cdn.example/a.png)",
      "",
      "```",
      "![skip](https://cdn.example/skip.png)",
      "```",
      "",
      "![b](http://cdn.example/b.jpg \"title\")",
      "",
      "![local](/vault/media/x/y.png)",
    ].join("\n");
    expect(extractMarkdownRemoteImageRefs(body).map((r) => r.rawUrl)).toEqual([
      "https://cdn.example/a.png",
      "http://cdn.example/b.jpg",
    ]);
  });

  it("extracts bare media URLs, media hyperlinks, and decodes entities for fetch", () => {
    const bare =
      "https://preview.redd.it/4p686rvjmlgh1.png?width=914&amp;format=png&amp;auto=webp&amp;s=abc";
    const linked =
      "https://preview.redd.it/eocun9oheogh1.png?width=944&amp;format=png&amp;auto=webp&amp;s=def";
    const body = [
      "Intro",
      "",
      bare,
      "",
      `[Sorry for the language](${linked})`,
      "",
      "See https://www.reddit.com/r/ObsidianMD/comments/1vbxnmo/title/",
      "and https://github.com/ElsaTam/obsidian-extended-graph",
      "",
      "```",
      "https://cdn.example/skip.png",
      "```",
    ].join("\n");
    const refs = extractMarkdownRemoteImageRefs(body);
    expect(refs.map((r) => ({ rawUrl: r.rawUrl, kind: r.kind, fetchUrl: r.fetchUrl }))).toEqual([
      {
        rawUrl: bare,
        kind: "bare",
        fetchUrl:
          "https://preview.redd.it/4p686rvjmlgh1.png?width=914&format=png&auto=webp&s=abc",
      },
      {
        rawUrl: linked,
        kind: "link",
        fetchUrl:
          "https://preview.redd.it/eocun9oheogh1.png?width=944&format=png&auto=webp&s=def",
      },
    ]);
  });

  it("rewrites remote image destinations to local paths", () => {
    const body = "![a](https://cdn.example/a.png)\n\n![b](https://cdn.example/b.png)";
    const next = rewriteMarkdownRemoteImageUrls(
      body,
      new Map([
        ["https://cdn.example/a.png", "/vault/media/id/a.png"],
        ["https://cdn.example/b.png", "/vault/media/id/b.png"],
      ]),
    );
    expect(next).toBe(
      "![a](/vault/media/id/a.png)\n\n![b](/vault/media/id/b.png)",
    );
  });

  it("rewrites bare media URLs and media hyperlinks into image embeds", () => {
    const bare =
      "https://preview.redd.it/a.png?width=1&amp;format=png";
    const linked =
      "https://preview.redd.it/b.png?width=2&amp;format=png";
    const body = `${bare}\n\n[caption](${linked})`;
    const next = rewriteMarkdownRemoteImageUrls(
      body,
      new Map([
        [bare, "/vault/media/id/a.png"],
        [linked, "/vault/media/id/b.png"],
      ]),
    );
    expect(next).toBe(
      "![](/vault/media/id/a.png)\n\n![caption](/vault/media/id/b.png)",
    );
  });

  it("preserves image titles when rewriting", () => {
    const body = '![a](https://cdn.example/a.png "title")';
    const next = rewriteMarkdownRemoteImageUrls(
      body,
      new Map([["https://cdn.example/a.png", "/vault/media/id/a.png"]]),
    );
    expect(next).toBe('![a](/vault/media/id/a.png "title")');
  });

  it("extracts reference-style, protocol-relative, and HTTPS case", () => {
    const body = [
      "![one][ref]",
      "",
      "![two](HTTPS://cdn.example/Two.PNG)",
      "",
      "![three](//cdn.example/three.jpg)",
      "",
      "[ref]: https://cdn.example/ref.png",
    ].join("\n");
    expect(extractMarkdownRemoteImageRefs(body).map((r) => r.rawUrl)).toEqual([
      "HTTPS://cdn.example/Two.PNG",
      "//cdn.example/three.jpg",
      "https://cdn.example/ref.png",
    ]);
  });

  it("builds YouTube teaser download URL without using it for display", () => {
    expect(
      youtubeTeaserDownloadUrl("https://www.youtube.com/watch?v=dQw4w9WgXcQ"),
    ).toBe("https://img.youtube.com/vi/dQw4w9WgXcQ/mqdefault.jpg");
  });
});

describe("localizeRemoteDisplayAssets (#739)", () => {
  let dataDir = "";
  const fs = new NodeFileSystemAdapter();

  afterEach(async () => {
    if (dataDir) {
      await rm(dataDir, { recursive: true, force: true });
      dataDir = "";
    }
  });

  async function seedNote(title: string, body: string, url: string | null = null) {
    dataDir = await mkdtemp(join(tmpdir(), "collector-localize-"));
    const sql = new MemorySqlAdapter();
    const ctx = { fs, index: new SqlVaultIndexStore(sql) };
    const { meta, path } = await createVault(ctx, dataDir, { name: "Vault" });
    const itemId = `${createId()}.md`;
    await upsertItem(ctx, path, meta.id, {
      item: {
        id: itemId,
        vault_id: meta.id,
        title,
        description: "",
        url,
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
      },
      content: body,
    });
    return { ctx, path, vaultId: meta.id, itemId };
  }

  it("downloads markdown images, attaches them, and rewrites body", async () => {
    const { ctx, path, vaultId, itemId } = await seedNote(
      "With image",
      "See ![shot](https://cdn.example/shot.png)",
    );
    const bytes = new Uint8Array([1, 2, 3, 4]);
    const fetched: string[] = [];

    const result = await localizeRemoteDisplayAssets({
      ctx,
      vaultPath: path,
      vaultId,
      itemId,
      rawMarkdown: await readItemRawMarkdown(fs, path, itemId),
      fetchBytes: async (url) => {
        fetched.push(url);
        return bytes;
      },
      encodeCoverWebp: async () => ({ data: new Uint8Array([9, 9]), size: { width: 9, height: 9 } }),
    });

    expect(fetched).toEqual(["https://cdn.example/shot.png"]);
    expect(result.changed).toBe(true);
    expect(result.text).not.toContain("https://cdn.example/shot.png");
    expect(result.text).toMatch(/!\[[^\]]*\]\(\/.*shot\.png\)/);
    const media = await listMediaFiles(fs, path, itemId);
    expect(media).toHaveLength(1);
    expect(media[0]!.filename).toBe("shot.png");
  });

  it("localizes bare media URLs and media hyperlinks (Reddit selftext forms)", async () => {
    const bare =
      "https://preview.redd.it/aaaa.png?width=914&amp;format=png&amp;s=1";
    const linked =
      "https://preview.redd.it/bbbb.png?width=944&amp;format=png&amp;s=2";
    const { ctx, path, vaultId, itemId } = await seedNote(
      "Reddit selftext",
      [
        "Intro",
        "",
        bare,
        "",
        `[caption](${linked})`,
        "",
        "See https://www.reddit.com/r/ObsidianMD/comments/1vbxnmo/title/",
      ].join("\n"),
    );
    const fetched: string[] = [];

    const result = await localizeRemoteDisplayAssets({
      ctx,
      vaultPath: path,
      vaultId,
      itemId,
      rawMarkdown: await readItemRawMarkdown(fs, path, itemId),
      fetchBytes: async (url) => {
        fetched.push(url);
        const marker = url.includes("aaaa") ? 1 : 2;
        return new Uint8Array([1, 2, 3, marker]);
      },
      encodeCoverWebp: async () => ({
        data: new Uint8Array([9]),
        size: { width: 9, height: 9 },
      }),
    });

    expect(fetched.sort()).toEqual(
      [
        "https://preview.redd.it/aaaa.png?width=914&format=png&s=1",
        "https://preview.redd.it/bbbb.png?width=944&format=png&s=2",
      ].sort(),
    );
    expect(result.changed).toBe(true);
    expect(result.text).not.toContain("preview.redd.it");
    expect(result.text).toContain(
      "https://www.reddit.com/r/ObsidianMD/comments/1vbxnmo/title/",
    );
    expect(result.text).toMatch(/!\[\]\(\/.*aaaa\.png\)/);
    expect(result.text).toMatch(/!\[caption\]\(\/.*bbbb\.png\)/);
    const media = await listMediaFiles(fs, path, itemId);
    expect(media).toHaveLength(2);
  });

  it("fails hard when markdown image download fails (no keep-remote)", async () => {
    const { ctx, path, vaultId, itemId } = await seedNote(
      "Broken",
      "![x](https://cdn.example/missing.png)",
    );

    await expect(
      localizeRemoteDisplayAssets({
        ctx,
        vaultPath: path,
        vaultId,
        itemId,
        rawMarkdown: await readItemRawMarkdown(fs, path, itemId),
        fetchBytes: async () => {
          throw new Error("network down");
        },
        encodeCoverWebp: async () => ({ data: new Uint8Array([1]), size: { width: 1, height: 1 } }),
      }),
    ).rejects.toThrow(/failed to download markdown image/);

    const raw = await readItemRawMarkdown(fs, path, itemId);
    // Source on disk unchanged — localize did not write.
    expect(raw).toContain("https://cdn.example/missing.png");
  });

  it("downloads remote FM thumbnail into cover.webp and clears FM", async () => {
    const { ctx, path, vaultId, itemId } = await seedNote("Thumb", "body");
    const raw = serializeDocumentMarkdown(
      {
        title: "Thumb",
        thumbnail: "https://cdn.example/cover.jpg",
      },
      "body",
    );

    const result = await localizeRemoteDisplayAssets({
      ctx,
      vaultPath: path,
      vaultId,
      itemId,
      rawMarkdown: raw,
      fetchBytes: async () => new Uint8Array([7, 7, 7]),
      encodeCoverWebp: async (data) => {
        expect(data).toEqual(new Uint8Array([7, 7, 7]));
        return { data: new Uint8Array([8, 8, 8]), size: { width: 8, height: 8 } };
      },
    });

    expect(result.changed).toBe(true);
    expect(result.text).not.toMatch(/thumbnail:\s*https:/);
    expect(await fs.exists(itemCoverPath(path, itemId))).toBe(true);
    expect(await fs.readBinary(itemCoverPath(path, itemId))).toEqual(
      new Uint8Array([8, 8, 8]),
    );
    expect(JSON.parse(await fs.readText(itemCoverSizePath(path, itemId)))).toEqual({
      width: 8,
      height: 8,
    });
  });

  it("downloads YouTube teaser once when cover is missing", async () => {
    const yt = "https://www.youtube.com/watch?v=dQw4w9WgXcQ";
    const { ctx, path, vaultId, itemId } = await seedNote("YT", "clip", yt);
    const fetched: string[] = [];

    const result = await localizeRemoteDisplayAssets({
      ctx,
      vaultPath: path,
      vaultId,
      itemId,
      rawMarkdown: await readItemRawMarkdown(fs, path, itemId),
      itemUrl: yt,
      fetchBytes: async (url) => {
        fetched.push(url);
        return new Uint8Array([3, 3, 3]);
      },
      encodeCoverWebp: async () => ({ data: new Uint8Array([4, 4, 4]), size: { width: 4, height: 4 } }),
    });

    expect(fetched).toEqual([
      "https://img.youtube.com/vi/dQw4w9WgXcQ/mqdefault.jpg",
    ]);
    expect(result.changed).toBe(true);
    expect(await fs.exists(itemCoverPath(path, itemId))).toBe(true);
  });

  it("does not re-fetch YouTube teaser when cover.webp already exists", async () => {
    const yt = "https://www.youtube.com/watch?v=dQw4w9WgXcQ";
    const { ctx, path, vaultId, itemId } = await seedNote("YT", "clip", yt);
    await fs.mkdir(itemCoverPath(path, itemId).replace(/\/cover\.webp$/, ""));
    await fs.writeBinary(itemCoverPath(path, itemId), new Uint8Array([1]));

    const result = await localizeRemoteDisplayAssets({
      ctx,
      vaultPath: path,
      vaultId,
      itemId,
      rawMarkdown: await readItemRawMarkdown(fs, path, itemId),
      itemUrl: yt,
      fetchBytes: async () => {
        throw new Error("must not fetch");
      },
      encodeCoverWebp: async () => {
        throw new Error("must not encode");
      },
    });

    expect(result.changed).toBe(false);
  });

  it("downloads multiple markdown images with bounded concurrency (#787)", async () => {
    const urls = [
      "https://cdn.example/a.png",
      "https://cdn.example/b.png",
      "https://cdn.example/c.png",
      "https://cdn.example/d.png",
      "https://cdn.example/e.png",
    ];
    const { ctx, path, vaultId, itemId } = await seedNote(
      "Multi",
      urls.map((url, i) => `![i${i}](${url})`).join("\n"),
    );

    let inFlight = 0;
    let peakInFlight = 0;
    const fetched: string[] = [];

    const result = await localizeRemoteDisplayAssets({
      ctx,
      vaultPath: path,
      vaultId,
      itemId,
      rawMarkdown: await readItemRawMarkdown(fs, path, itemId),
      fetchBytes: async (url) => {
        inFlight += 1;
        peakInFlight = Math.max(peakInFlight, inFlight);
        fetched.push(url);
        try {
          await new Promise((resolve) => setTimeout(resolve, 25));
          // Distinct bytes per URL — attach is content-idempotent; identical
          // payloads would collapse to one media row and one rewrite target.
          const marker = url.charCodeAt(url.length - 5);
          return new Uint8Array([1, 2, 3, 4, marker]);
        } finally {
          inFlight -= 1;
        }
      },
      encodeCoverWebp: async () => ({
        data: new Uint8Array([9]),
        size: { width: 9, height: 9 },
      }),
    });

    expect(peakInFlight).toBeGreaterThan(1);
    expect(peakInFlight).toBeLessThanOrEqual(DISK_ITEM_READ_CONCURRENCY);
    expect(fetched).toHaveLength(urls.length);
    expect(new Set(fetched)).toEqual(new Set(urls));
    expect(result.changed).toBe(true);
    for (const url of urls) {
      expect(result.text).not.toContain(url);
    }
    expect(result.text).toMatch(
      /!\[i0\]\(\/.*a\.png\)[\s\S]*!\[i1\]\(\/.*b\.png\)[\s\S]*!\[i2\]\(\/.*c\.png\)[\s\S]*!\[i3\]\(\/.*d\.png\)[\s\S]*!\[i4\]\(\/.*e\.png\)/,
    );
    const media = await listMediaFiles(fs, path, itemId);
    expect(media).toHaveLength(urls.length);
    expect(new Set(media.map((m) => m.filename))).toEqual(
      new Set(["a.png", "b.png", "c.png", "d.png", "e.png"]),
    );
  });

  it("does not leave attached media when a later download fails", async () => {
    const urls = [
      "https://cdn.example/a.png",
      "https://cdn.example/b.png",
      "https://cdn.example/c.png",
    ];
    const { ctx, path, vaultId, itemId } = await seedNote(
      "Partial",
      urls.map((url, i) => `![i${i}](${url})`).join("\n"),
    );
    let inFlight = 0;
    let peakInFlight = 0;
    await expect(
      localizeRemoteDisplayAssets({
        ctx,
        vaultPath: path,
        vaultId,
        itemId,
        rawMarkdown: await readItemRawMarkdown(fs, path, itemId),
        fetchBytes: async (url) => {
          inFlight += 1;
          peakInFlight = Math.max(peakInFlight, inFlight);
          try {
            await new Promise((resolve) => setTimeout(resolve, 25));
            if (url.endsWith("/b.png")) {
              throw new Error("second failed");
            }
            return new Uint8Array([1, 2, 3]);
          } finally {
            inFlight -= 1;
          }
        },
        encodeCoverWebp: async () => ({ data: new Uint8Array([9]), size: { width: 9, height: 9 } }),
      }),
    ).rejects.toThrow(/second failed/);

    expect(peakInFlight).toBeGreaterThan(1);
    expect(peakInFlight).toBeLessThanOrEqual(DISK_ITEM_READ_CONCURRENCY);
    expect(await listMediaFiles(fs, path, itemId)).toEqual([]);
    const raw = await readItemRawMarkdown(fs, path, itemId);
    expect(raw).toContain("https://cdn.example/a.png");
  });

  it("cleans up attached media when cover encode fails after attach", async () => {
    const { ctx, path, vaultId, itemId } = await seedNote(
      "Encode fail",
      "body",
    );
    const raw =
      "---\ntitle: Encode fail\nthumbnail: https://cdn.example/thumb.jpg\n---\n\n![a](https://cdn.example/a.png)\n";
    await expect(
      localizeRemoteDisplayAssets({
        ctx,
        vaultPath: path,
        vaultId,
        itemId,
        rawMarkdown: raw,
        fetchBytes: async () => new Uint8Array([1, 2, 3, 4]),
        encodeCoverWebp: async () => {
          throw new Error("encode blew up");
        },
      }),
    ).rejects.toThrow(/encode blew up/);

    expect(await listMediaFiles(fs, path, itemId)).toEqual([]);
  });

  it("keeps downloaded file and clears frontmatter thumbnail when encodeCoverWebp returns null (#1016)", async () => {
    const { ctx, path, vaultId, itemId } = await seedNote(
      "Undecodable thumb",
      "![valid](https://cdn.example/fig.png)",
    );
    const raw = (await readItemRawMarkdown(fs, path, itemId)).replace(
      "---\n",
      "---\nthumbnail: https://cdn.example/favicon.ico\n",
    );

    const result = await localizeRemoteDisplayAssets({
      ctx,
      vaultPath: path,
      vaultId,
      itemId,
      rawMarkdown: raw,
      fetchBytes: async (url) =>
        url.includes("favicon")
          ? new Uint8Array([0, 0, 1, 0])
          : new Uint8Array([137, 80, 78, 71]),
      encodeCoverWebp: async () => null,
    });

    expect(result.changed).toBe(true);
    expect(result.text).not.toContain("https://cdn.example/");
    expect(await fs.exists(itemCoverPath(path, itemId))).toBe(false);
    const media = await listMediaFiles(fs, path, itemId);
    expect(media).toHaveLength(2);
    expect(media.map((m) => m.filename).sort()).toEqual([
      "favicon.ico",
      "fig.png",
    ]);
  });
});
