/**
 * Host-client handlers for MCP tools (Node). Paired 1:1 with
 * `COLLECTOR_MCP_TOOL_DEFS` via `satisfies` — no third name list.
 */

import { SEARCH_PAGE_SIZE, type MediaWithPath } from "@collector/api";
import type { CollectorHostServiceClient } from "@collector/client";
import type { ContentType, ItemFile, MediaFileMeta } from "@collector/shared";
import { readFile } from "node:fs/promises";
import { basename } from "node:path";
import { COLLECTOR_MCP_TOOL_DEFS } from "./mcp-tool-defs.js";

async function resolveMediaFileInput(args: {
  filename?: string;
  dataBase64?: string;
  sourcePath?: string;
}): Promise<{ name: string; bytes: Uint8Array }> {
  const hasBase64 = args.dataBase64 !== undefined && args.dataBase64 !== "";
  const hasPath = args.sourcePath !== undefined && args.sourcePath !== "";
  if (hasBase64 === hasPath) {
    throw new Error("Provide exactly one of dataBase64 or sourcePath");
  }
  if (hasPath) {
    const sourcePath = args.sourcePath!;
    const bytes = new Uint8Array(await readFile(sourcePath));
    const name = args.filename?.trim() || basename(sourcePath);
    if (!name) {
      throw new Error("filename is required when sourcePath has no basename");
    }
    return { name, bytes };
  }
  const name = args.filename?.trim();
  if (!name) {
    throw new Error("filename is required when dataBase64 is set");
  }
  return {
    name,
    bytes: Uint8Array.from(Buffer.from(args.dataBase64!, "base64")),
  };
}

/** Agent-facing item: tag names instead of UUIDs; no vault_id / collection_ids. */
type McpItem = Omit<ItemFile, "vault_id" | "collection_ids" | "tag_ids"> & {
  tags: string[];
};

type McpMedia = Omit<MediaFileMeta | MediaWithPath, "item_id" | "absolute_path">;

async function resolveTagNames(
  client: CollectorHostServiceClient,
  items: ItemFile[],
): Promise<Map<string, string>> {
  const needsLookup = items.some((item) => item.tag_ids.length > 0);
  if (!needsLookup) {
    return new Map();
  }
  const tags = await client.tags.listTags();
  return new Map(tags.map((tag) => [tag.id, tag.name]));
}

function projectItem(item: ItemFile, tagNamesById: Map<string, string>): McpItem {
  const {
    vault_id: _vaultId,
    collection_ids: _collectionIds,
    tag_ids,
    ...rest
  } = item;
  return {
    ...rest,
    tags: tag_ids.map((id) => {
      const name = tagNamesById.get(id);
      if (name === undefined) {
        throw new Error(`Unknown tag id in item ${item.id}: ${id}`);
      }
      return name;
    }),
  };
}

async function projectMcpItems(
  items: ItemFile[],
  client: CollectorHostServiceClient,
): Promise<McpItem[]> {
  const tagNamesById = await resolveTagNames(client, items);
  return items.map((item) => projectItem(item, tagNamesById));
}

async function projectMcpItem(
  item: ItemFile,
  client: CollectorHostServiceClient,
): Promise<McpItem> {
  const [projected] = await projectMcpItems([item], client);
  if (projected === undefined) {
    throw new Error(`Failed to project item ${item.id}`);
  }
  return projected;
}

function projectMcpMedia(media: MediaFileMeta | MediaWithPath): McpMedia {
  const { item_id: _itemId, ...rest } = media as MediaWithPath;
  const { absolute_path: _abs, ...clean } = rest;
  return clean;
}

type ToolName = (typeof COLLECTOR_MCP_TOOL_DEFS)[number]["name"];

type McpToolRun = (
  args: Record<string, unknown>,
  client: CollectorHostServiceClient,
) => Promise<unknown>;

/**
 * One run per tool-table name. Typecheck fails if a def is missing a run
 * or a run references an unknown tool.
 */
export const COLLECTOR_MCP_TOOL_RUNS = {
  collector_health: (_args, client) => client.health(),

  collector_search: async (args, client) => {
    const result = await client.items.searchItems(args.query as string, "all");
    return {
      ...result,
      items: await projectMcpItems(result.items, client),
    };
  },

  collector_get_item: async (args, client) => {
    const result = await client.items.getItemById(args.itemId as string);
    return {
      item: await projectMcpItem(result.item, client),
      content: result.content,
    };
  },

  collector_create_item: async (args, client) =>
    projectMcpItem(
      await client.items.createItem({
        title: args.title as string,
        content_type: args.content_type as ContentType,
        ...(args.description === undefined
          ? {}
          : { description: args.description as string }),
        ...(args.url === undefined ? {} : { url: args.url as string | null }),
        ...(args.content === undefined
          ? {}
          : { content: args.content as string | null }),
        ...(args.folder_path === undefined
          ? {}
          : { folder_path: args.folder_path as string }),
      }),
      client,
    ),

  collector_update_item: async (args, client) =>
    projectMcpItem(
      await client.items.updateItem(args.itemId as string, {
        ...(args.title === undefined ? {} : { title: args.title as string }),
        ...(args.description === undefined
          ? {}
          : { description: args.description as string }),
        ...(args.url === undefined ? {} : { url: args.url as string | null }),
        ...(args.content === undefined
          ? {}
          : { content: args.content as string | null }),
        ...(args.content_type === undefined
          ? {}
          : { content_type: args.content_type as ContentType }),
        ...(args.tags === undefined ? {} : { tags: args.tags as string[] }),
        ...(args.folder_path === undefined
          ? {}
          : { folder_path: args.folder_path as string }),
      }),
      client,
    ),

  collector_get_item_source: (args, client) =>
    client.items.getItemSource(args.itemId as string),

  collector_update_item_source: async (args, client) =>
    projectMcpItem(
      await client.items.updateItemSource(
        args.itemId as string,
        args.rawMarkdown as string,
      ),
      client,
    ),

  collector_wait_derived: async (args, client) => {
    const result = await client.items.waitDerived(
      args.itemId as string,
      args.contentRevision as number,
      {
        ...(args.timeoutMs === undefined
          ? {}
          : { timeoutMs: args.timeoutMs as number }),
      },
    );
    return {
      status: result.status,
      contentRevision: result.contentRevision,
    };
  },

  collector_delete_item: async (args, client) => {
    const itemId = args.itemId as string;
    await client.items.deleteItem(itemId);
    return { ok: true, deleted: itemId };
  },

  collector_create_folder: async (args, client) => {
    const path = await client.folders.createFolder(args.folderPath as string);
    return { ok: true, path };
  },

  collector_list_folders: (_args, client) => client.folders.listFolderTree(),

  collector_list_folder_items: async (args, client) => {
    const folderPath = args.folderPath as string;
    const sortKey = args.sortKey as string | undefined;
    const sortDir = args.sortDir as string | undefined;
    let items: ItemFile[];
    if (sortKey === undefined && sortDir === undefined) {
      items = await client.folders.listFolderItems(folderPath);
    } else if (sortKey === undefined || sortDir === undefined) {
      throw new Error(
        "collector_list_folder_items: sortKey and sortDir must be used together",
      );
    } else if (sortDir !== "asc" && sortDir !== "desc") {
      throw new Error(
        "collector_list_folder_items: sortDir must be asc or desc",
      );
    } else {
      items = await client.folders.listFolderItems(folderPath, {
        key: sortKey,
        dir: sortDir,
      });
    }
    return projectMcpItems(items, client);
  },

  collector_rename_folder: async (args, client) => {
    const path = await client.folders.renameFolder(
      args.oldPath as string,
      args.newPath as string,
    );
    return { ok: true, path };
  },

  collector_move_folder: async (args, client) => {
    const path = await client.folders.renameFolder(
      args.oldPath as string,
      args.newPath as string,
    );
    return { ok: true, path };
  },

  collector_delete_folder: async (args, client) => {
    const folderPath = args.folderPath as string;
    await client.folders.deleteFolder(folderPath);
    return { ok: true, deleted: folderPath };
  },

  collector_move_item: async (args, client) =>
    projectMcpItem(
      await client.folders.moveItemToFolderPath(
        args.itemId as string,
        args.folderPath as string,
      ),
      client,
    ),

  collector_list_item_media: async (args, client) => {
    const media = await client.media.listItemMedia(args.itemId as string);
    return media.map(projectMcpMedia);
  },

  collector_attach_media: async (args, client) => {
    const file = await resolveMediaFileInput({
      filename: args.filename as string | undefined,
      dataBase64: args.dataBase64 as string | undefined,
      sourcePath: args.sourcePath as string | undefined,
    });
    const attached = await client.media.attachMediaFiles(
      args.itemId as string,
      [file],
    );
    const first = attached[0];
    if (first === undefined) {
      throw new Error(
        `collector_attach_media: host returned no media for ${args.itemId as string}`,
      );
    }
    return projectMcpMedia(first);
  },

  collector_replace_media: async (args, client) => {
    const file = await resolveMediaFileInput({
      filename: args.filename as string | undefined,
      dataBase64: args.dataBase64 as string | undefined,
      sourcePath: args.sourcePath as string | undefined,
    });
    return projectMcpMedia(
      await client.media.replaceItemMedia(
        args.itemId as string,
        args.mediaId as string,
        file,
      ),
    );
  },

  collector_delete_media: async (args, client) => {
    const mediaId = args.mediaId as string;
    await client.media.deleteItemMedia(args.itemId as string, mediaId);
    return { ok: true, deleted: mediaId };
  },

  collector_set_item_cover: async (args, client) =>
    projectMcpItem(
      await client.media.setItemCoverFromMedia(
        args.itemId as string,
        args.mediaId as string,
      ),
      client,
    ),

  collector_discover_extract_candidates: (args, client) =>
    client.extract.discoverExtractCandidates(args.itemId as string),

  collector_extract_item_candidate: async (args, client) => {
    const meta = args.meta as Record<string, string> | undefined;
    await client.extract.extractItemCandidate(args.itemId as string, {
      extractorId: args.extractorId as string,
      url: args.url as string,
      ...(meta === undefined ? {} : { meta }),
    });
    return { ok: true };
  },

  collector_query_wanted_link_targets: (args, client) => {
    const limit =
      args.limit === undefined ? SEARCH_PAGE_SIZE : (args.limit as number);
    const offset = args.offset === undefined ? 0 : (args.offset as number);
    const sortKey = args.sortKey as string | undefined;
    const sortDir = args.sortDir as string | undefined;
    let sort:
      | { key: "source_count" | "raw_target"; dir: "asc" | "desc" }
      | undefined;
    if (sortKey === undefined && sortDir === undefined) {
      sort = { key: "source_count", dir: "desc" };
    } else if (sortKey === undefined || sortDir === undefined) {
      throw new Error(
        "collector_query_wanted_link_targets: sortKey and sortDir must be used together",
      );
    } else if (sortKey !== "source_count" && sortKey !== "raw_target") {
      throw new Error(
        "collector_query_wanted_link_targets: sortKey must be source_count or raw_target",
      );
    } else if (sortDir !== "asc" && sortDir !== "desc") {
      throw new Error(
        "collector_query_wanted_link_targets: sortDir must be asc or desc",
      );
    } else {
      sort = { key: sortKey, dir: sortDir };
    }
    return client.items.queryWantedLinkTargets({ limit, offset }, sort);
  },

  collector_list_wanted_link_target_sources: (args, client) => {
    const resolveStatus = args.resolveStatus as string;
    if (resolveStatus !== "unresolved" && resolveStatus !== "ambiguous") {
      throw new Error(
        "collector_list_wanted_link_target_sources: resolveStatus must be unresolved or ambiguous",
      );
    }
    const limit = args.limit as number | undefined;
    const offset = args.offset as number | undefined;
    const page =
      limit === undefined && offset === undefined
        ? undefined
        : {
            limit: limit ?? 100,
            offset: offset ?? 0,
          };
    return client.items.listWantedLinkTargetSources(
      {
        rawTarget: args.rawTarget as string,
        resolveStatus,
      },
      page,
    );
  },

  collector_query_broken_outgoing_link_sources: (args, client) => {
    const limit =
      args.limit === undefined ? SEARCH_PAGE_SIZE : (args.limit as number);
    const offset = args.offset === undefined ? 0 : (args.offset as number);
    const sortKey = args.sortKey as string | undefined;
    const sortDir = args.sortDir as string | undefined;
    let sort:
      | { key: "broken_count" | "title"; dir: "asc" | "desc" }
      | undefined;
    if (sortKey === undefined && sortDir === undefined) {
      sort = { key: "broken_count", dir: "desc" };
    } else if (sortKey === undefined || sortDir === undefined) {
      throw new Error(
        "collector_query_broken_outgoing_link_sources: sortKey and sortDir must be used together",
      );
    } else if (sortKey !== "broken_count" && sortKey !== "title") {
      throw new Error(
        "collector_query_broken_outgoing_link_sources: sortKey must be broken_count or title",
      );
    } else if (sortDir !== "asc" && sortDir !== "desc") {
      throw new Error(
        "collector_query_broken_outgoing_link_sources: sortDir must be asc or desc",
      );
    } else {
      sort = { key: sortKey, dir: sortDir };
    }
    return client.items.queryBrokenOutgoingLinkSources({ limit, offset }, sort);
  },
} as const satisfies Record<ToolName, McpToolRun>;
