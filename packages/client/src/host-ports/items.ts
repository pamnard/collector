import type {
  AdjacentItemsResult,
  CreateItemInput,
  DashboardItemSort,
  ExportItemPdfJobSnapshot,
  GetItemResult,
  ImportDroppedFilesInput,
  ImportDroppedFilesResult,
  ImportFolderInput,
  ImportFolderJobSnapshot,
  IndexQueryResult,
  ItemsPort,
  NavFilter,
  SearchItemsResult,
  UpdateItemInput,
  WaitDerivedResult,
} from "@collector/api";
import type { ItemFile } from "@collector/shared";
import type { HostWireClient } from "@collector/service/wire";
import { bytesToBase64 } from "../bytes-to-base64.js";
import type { HostSessionCtx } from "../host-session-ctx.js";
import { hydrateHostItems } from "./items-hydrate.js";

/** Thin query/search RPC wrappers. */
function createItemsQueryMethods(
  transport: HostWireClient,
): Pick<ItemsPort, "searchItems" | "queryIndex"> {
  return {
    searchItems: (
      query: string,
      filter: NavFilter,
      page?: { limit: number; offset: number },
    ): Promise<SearchItemsResult> =>
      transport.request("searchItems", {
        query,
        filter,
        ...(page === undefined ? {} : { page }),
      }) as Promise<SearchItemsResult>,
    queryIndex: (
      filter: NavFilter,
      query: string | undefined,
      page: { limit: number; offset: number },
      sort?: DashboardItemSort,
    ): Promise<IndexQueryResult> =>
      transport.request("queryIndex", {
        filter,
        query,
        page,
        sort,
      }) as Promise<IndexQueryResult>,
  };
}

/** Single-item reads and link helpers. */
function createItemsReadMethods(
  transport: HostWireClient,
): Pick<
  ItemsPort,
  | "getItemById"
  | "getAdjacentItems"
  | "findSimilarItems"
  | "suggestItemFolderMoves"
  | "resolveContentTextLinks"
  | "listItemBacklinks"
  | "listItemOutboundLinks"
  | "queryWantedLinkTargets"
  | "listWantedLinkTargetSources"
  | "queryBrokenOutgoingLinkSources"
  | "addUserEdge"
  | "removeUserEdge"
  | "listUserEdges"
  | "getItemSource"
> {
  return {
    getItemById: (itemId: string): Promise<GetItemResult> =>
      transport.request("getItemById", { itemId }) as Promise<GetItemResult>,
    getAdjacentItems: (itemId: string): Promise<AdjacentItemsResult> =>
      transport.request("getAdjacentItems", {
        itemId,
      }) as Promise<AdjacentItemsResult>,
    findSimilarItems: (itemId: string, limit: number) =>
      transport.request("findSimilarItems", {
        itemId,
        limit,
      }) as ReturnType<ItemsPort["findSimilarItems"]>,
    suggestItemFolderMoves: (itemId: string, limit: number) =>
      transport.request("suggestItemFolderMoves", {
        itemId,
        limit,
      }) as ReturnType<ItemsPort["suggestItemFolderMoves"]>,
    resolveContentTextLinks: (itemId: string, body: string) =>
      transport.request("resolveContentTextLinks", {
        itemId,
        body,
      }) as ReturnType<ItemsPort["resolveContentTextLinks"]>,
    listItemBacklinks: (itemId: string) =>
      transport.request("listItemBacklinks", {
        itemId,
      }) as ReturnType<ItemsPort["listItemBacklinks"]>,
    listItemOutboundLinks: (itemId: string) =>
      transport.request("listItemOutboundLinks", {
        itemId,
      }) as ReturnType<ItemsPort["listItemOutboundLinks"]>,
    queryWantedLinkTargets: (page, sort) =>
      transport.request("queryWantedLinkTargets", {
        page,
        sort,
      }) as ReturnType<ItemsPort["queryWantedLinkTargets"]>,
    listWantedLinkTargetSources: (target, page) =>
      transport.request("listWantedLinkTargetSources", {
        rawTarget: target.rawTarget,
        resolveStatus: target.resolveStatus,
        page,
      }) as ReturnType<ItemsPort["listWantedLinkTargetSources"]>,
    queryBrokenOutgoingLinkSources: (page, sort) =>
      transport.request("queryBrokenOutgoingLinkSources", {
        page,
        sort,
      }) as ReturnType<ItemsPort["queryBrokenOutgoingLinkSources"]>,
    addUserEdge: (itemId: string, otherItemId: string) =>
      transport.request("addUserEdge", {
        itemId,
        otherItemId,
      }) as ReturnType<ItemsPort["addUserEdge"]>,
    removeUserEdge: (itemId: string, otherItemId: string) =>
      transport.request("removeUserEdge", {
        itemId,
        otherItemId,
      }) as ReturnType<ItemsPort["removeUserEdge"]>,
    listUserEdges: (itemId: string) =>
      transport.request("listUserEdges", {
        itemId,
      }) as ReturnType<ItemsPort["listUserEdges"]>,
    getItemSource: (itemId: string): Promise<string> =>
      transport.request("getItemSource", { itemId }) as Promise<string>,
  };
}

/** Create / update / delete / import wrappers. */
function createItemsWriteMethods(
  transport: HostWireClient,
): Pick<
  ItemsPort,
  | "updateItemSource"
  | "createItem"
  | "updateItem"
  | "deleteItem"
  | "importDroppedFiles"
  | "importFolder"
  | "getImportFolderJob"
  | "exportItemPdf"
  | "getExportItemPdfJob"
  | "waitDerived"
> {
  return {
    updateItemSource: (
      itemId: string,
      rawMarkdown: string,
    ): Promise<ItemFile> =>
      transport.request("updateItemSource", {
        itemId,
        rawMarkdown,
      }) as Promise<ItemFile>,
    createItem: (input: CreateItemInput): Promise<ItemFile> =>
      transport.request(
        "createItem",
        input as unknown as Record<string, unknown>,
      ) as Promise<ItemFile>,
    updateItem: (
      itemId: string,
      input: UpdateItemInput,
    ): Promise<ItemFile> =>
      transport.request("updateItem", {
        itemId,
        input,
      }) as Promise<ItemFile>,
    deleteItem: async (itemId: string): Promise<void> => {
      await transport.request("deleteItem", { itemId });
    },
    importDroppedFiles: async (
      input: ImportDroppedFilesInput,
    ): Promise<ImportDroppedFilesResult> =>
      transport.request("importDroppedFiles", {
        folder_path: input.folder_path,
        files: input.files.map((file) => ({
          relativePath: file.relativePath,
          filename: file.name,
          dataBase64: bytesToBase64(file.bytes),
        })),
      }) as Promise<ImportDroppedFilesResult>,
    importFolder: async (
      input: ImportFolderInput,
    ): Promise<{ jobId: string }> =>
      transport.request("importFolder", {
        sourceDirAbs: input.sourceDirAbs,
        ...(input.targetFolderPath === undefined
          ? {}
          : { targetFolderPath: input.targetFolderPath }),
      }) as Promise<{ jobId: string }>,
    getImportFolderJob: (jobId: string): Promise<ImportFolderJobSnapshot> =>
      transport.request("getImportFolderJob", {
        jobId,
      }) as Promise<ImportFolderJobSnapshot>,
    exportItemPdf: async (itemId: string): Promise<{ jobId: string }> =>
      transport.request("exportItemPdf", { itemId }) as Promise<{
        jobId: string;
      }>,
    getExportItemPdfJob: (jobId: string): Promise<ExportItemPdfJobSnapshot> =>
      transport.request("getExportItemPdfJob", {
        jobId,
      }) as Promise<ExportItemPdfJobSnapshot>,
    waitDerived: (
      itemId: string,
      contentRevision: number,
      options?: { timeoutMs?: number },
    ): Promise<WaitDerivedResult> =>
      transport.request("waitDerived", {
        itemId,
        contentRevision,
        ...(options?.timeoutMs === undefined
          ? {}
          : { timeoutMs: options.timeoutMs }),
      }) as Promise<WaitDerivedResult>,
  };
}

/**
 * Host items port: domain-grouped thin `transport.request` wrappers (#673).
 * Local logic lives only in `hydrateHostItems` (chunked `loadDashboardItems`).
 */
export function createHostItemsPort(ctx: HostSessionCtx): ItemsPort {
  const { transport } = ctx;
  return {
    ...createItemsQueryMethods(transport),
    hydrate: (ids, options) => hydrateHostItems(transport, ids, options),
    ...createItemsReadMethods(transport),
    ...createItemsWriteMethods(transport),
  };
}
