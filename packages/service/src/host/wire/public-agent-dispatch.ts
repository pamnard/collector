/**
 * Scoped public RPC dispatcher for `collector-mcp` and `collector-cli` (#1015).
 *
 * Only allowlisted public domain operations are registered here.
 * Internal UI-only methods (vault registry/switching, app settings, secrets,
 * sync plugins, index/jobs internals, PDF export, watchers) do not exist
 * on this surface and return `undefined` -> `unknown_method`.
 */

import type { CollectorApiError } from "@collector/api";
import type { ServiceDomainRuntime } from "../domain-runtime.js";
import { DOMAIN_DISPATCH_REGISTRY } from "./domain-dispatch/registry.js";
import type { DomainWireMethod } from "./domain-methods.js";
import { hostWireError, mapHandlerThrownToApiError } from "./errors.js";

export const PUBLIC_AGENT_WIRE_METHODS = [
  "searchItems",
  "getItemById",
  "getItemSource",
  "createItem",
  "updateItem",
  "updateItemSource",
  "deleteItem",
  "waitDerived",
  "importFolder",
  "getImportFolderJob",
  "queryWantedLinkTargets",
  "listWantedLinkTargetSources",
  "queryBrokenOutgoingLinkSources",
  "listTags",
  "createFolder",
  "listFolderTree",
  "listFolderItems",
  "renameFolder",
  "deleteFolder",
  "moveItemToFolderPath",
  "listItemMedia",
  "attachMediaFiles",
  "replaceItemMedia",
  "deleteItemMedia",
  "setItemCoverFromMedia",
  "discoverExtractCandidates",
  "extractItemCandidate",
] as const satisfies readonly DomainWireMethod[];

export type PublicAgentWireMethod = (typeof PUBLIC_AGENT_WIRE_METHODS)[number];

const PUBLIC_AGENT_METHOD_SET = new Set<string>(PUBLIC_AGENT_WIRE_METHODS);

const MEDIA_STRIP_METHODS = new Set<string>([
  "listItemMedia",
  "attachMediaFiles",
  "replaceItemMedia",
]);

function stripAbsolutePathRecord(value: unknown): unknown {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return value;
  }
  const { absolute_path: _removed, ...rest } = value as Record<string, unknown>;
  return rest;
}

function projectPublicAgentResult(method: string, result: unknown): unknown {
  if (!MEDIA_STRIP_METHODS.has(method)) {
    return result;
  }
  if (Array.isArray(result)) {
    return result.map(stripAbsolutePathRecord);
  }
  return stripAbsolutePathRecord(result);
}

export function sanitizePublicAgentMessage(
  message: string,
  internalPaths: readonly string[] = [],
): string {
  let sanitized = message;
  const sorted = [...internalPaths]
    .map((p) => p.trim())
    .filter((p) => p.length > 0)
    .sort((a, b) => b.length - a.length);
  for (const prefix of sorted) {
    if (sanitized.includes(prefix)) {
      sanitized = sanitized.split(prefix).join("[internal]");
    }
  }
  sanitized = sanitized.replace(/https?:\/\/127\.0\.0\.1:\d+/gi, "[internal]");
  sanitized = sanitized.replace(/https?:\/\/localhost:\d+/gi, "[internal]");
  return sanitized;
}

export function sanitizePublicAgentApiError(
  error: unknown,
  internalPaths: readonly string[] = [],
): CollectorApiError {
  const mapped = mapHandlerThrownToApiError(error);
  return {
    ...mapped,
    message: sanitizePublicAgentMessage(mapped.message, internalPaths),
  };
}

export function isPublicAgentWireMethod(
  method: string,
): method is PublicAgentWireMethod {
  return PUBLIC_AGENT_METHOD_SET.has(method);
}

export function createPublicAgentWireRequestHandler(
  runtime: ServiceDomainRuntime,
  options: { internalPaths?: readonly string[] } = {},
): (method: string, params?: unknown) => Promise<unknown | undefined> {
  const internalPaths = options.internalPaths ?? [];
  return async (method, params) => {
    if (!isPublicAgentWireMethod(method)) {
      return undefined;
    }
    const entry = DOMAIN_DISPATCH_REGISTRY[method];
    try {
      const result = await entry.handle(runtime, params);
      return projectPublicAgentResult(method, result);
    } catch (error) {
      throw hostWireError(sanitizePublicAgentApiError(error, internalPaths));
    }
  };
}
