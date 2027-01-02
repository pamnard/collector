import {
  applyItemCover,
  clearItemCover,
  itemCoverPath,
  listItemMediaWithPaths,
  type VaultContext,
} from "@collector/core";
import type { AppLocale, GeneratedCover, MediaType } from "@collector/shared";
import {
  generateCoverIdempotencyKey,
  generateCoverIdempotencyKeyPrefix,
  generateCoverJobType,
  translate,
  type GenerateCoverJobPayload,
  folderPathFromItemPath,
} from "@collector/shared";
import type { JobQueue, EnqueueResult } from "../job-queue.js";
import type { TypedJobHandler } from "../job-registry.js";
import type { JobHandlerResult } from "../job-types.js";
import type { VaultPresentationChangedPayload } from "../../vault-presentation-changed.js";

export type GenerateCoverFromMedia = (
  data: Uint8Array,
  filename: string,
  mediaType: MediaType,
) => Promise<GeneratedCover | null>;

/** Prefer on-disk path — worker reads the file (no whole-file heap buffer). */
export type GenerateCoverFromMediaPath = (
  absolutePath: string,
  filename: string,
  mediaType: MediaType,
) => Promise<GeneratedCover | null>;

function isEnoent(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    (error as NodeJS.ErrnoException).code === "ENOENT"
  );
}

export function createGenerateCoverHandler(deps: {
  getContext: () => VaultContext;
  resolveVaultPath: (vaultId: string) => Promise<string>;
  generateCoverFromMedia: GenerateCoverFromMedia;
  /**
   * When set, image and video covers use the on-disk path (no whole-file heap buffer).
   */
  generateCoverFromMediaPath?: GenerateCoverFromMediaPath;
  /** Drop host thumbnail path cache after on-disk cover write (#856). */
  invalidateThumbnailPathCache?: (itemId: string) => void;
  onVaultPresentationChanged?: (
    payload: VaultPresentationChangedPayload,
  ) => void;
  getLocale?: () => AppLocale;
}): TypedJobHandler<typeof generateCoverJobType.payload> {
  return async (job): Promise<JobHandlerResult> => {
    const {
      vaultId,
      itemId,
      mediaId,
      absolutePath,
      filename,
      mediaType,
      strict,
    } = job.payload;
    const vaultPath = await deps.resolveVaultPath(vaultId);
    const ctx = deps.getContext();

    const decodeCandidate = async (candidate: {
      absolutePath: string;
      filename: string;
      mediaType: "image" | "video";
    }): Promise<
      | { kind: "enoent" }
      | { kind: "undecodable" }
      | { kind: "cover"; cover: GeneratedCover }
    > => {
      if (deps.generateCoverFromMediaPath) {
        try {
          const cover = await deps.generateCoverFromMediaPath(
            candidate.absolutePath,
            candidate.filename,
            candidate.mediaType,
          );
          return cover ? { kind: "cover", cover } : { kind: "undecodable" };
        } catch (error) {
          if (isEnoent(error)) {
            return { kind: "enoent" };
          }
          throw error;
        }
      }

      let data: Uint8Array;
      try {
        data = await ctx.fs.readBinary(candidate.absolutePath);
      } catch (error) {
        // Rapid multi-delete can remove the candidate before this job runs (#875).
        if (isEnoent(error)) {
          return { kind: "enoent" };
        }
        throw error;
      }

      const cover = await deps.generateCoverFromMedia(
        data,
        candidate.filename,
        candidate.mediaType,
      );
      return cover ? { kind: "cover", cover } : { kind: "undecodable" };
    };

    const primary = await decodeCandidate({
      absolutePath,
      filename,
      mediaType,
    });
    if (primary.kind === "enoent") {
      return { status: "ok" };
    }

    let chosenMediaId = mediaId;
    let chosenCover: GeneratedCover | null =
      primary.kind === "cover" ? primary.cover : null;

    if (!chosenCover) {
      if (strict === true) {
        return {
          status: "fail",
          retryable: false,
          error: translate(
            deps.getLocale?.() ?? "en",
            "service.coverUnsupportedOrCorrupt",
          ),
        };
      }

      console.warn("[generateCover] skipping undecodable media candidate", {
        itemId,
        mediaId,
        filename,
      });

      const currentMedia = await listItemMediaWithPaths(ctx, vaultPath, itemId);
      const fallbacks = [
        ...currentMedia.filter(
          (entry) => entry.id !== mediaId && entry.media_type === "image",
        ),
        ...currentMedia.filter(
          (entry) => entry.id !== mediaId && entry.media_type === "video",
        ),
      ];

      for (const candidate of fallbacks) {
        const decoded = await decodeCandidate({
          absolutePath: candidate.absolute_path,
          filename: candidate.filename,
          mediaType: candidate.media_type as "image" | "video",
        });
        if (decoded.kind === "cover") {
          chosenMediaId = candidate.id;
          chosenCover = decoded.cover;
          break;
        }
      }

      if (!chosenCover) {
        const hadCover = await ctx.fs.exists(itemCoverPath(vaultPath, itemId));
        if (hadCover) {
          await clearItemCover(ctx, vaultPath, vaultId, itemId);
          deps.invalidateThumbnailPathCache?.(itemId);
          deps.onVaultPresentationChanged?.({
            vaultId,
            kind: "itemCoverChanged",
            itemId,
            folderPath: folderPathFromItemPath(itemId),
          });
        }
        return { status: "ok" };
      }
    }

    // Running job may outlive the media (or a clear). Do not resurrect cover (#875).
    const media = await listItemMediaWithPaths(ctx, vaultPath, itemId);
    const source = media.find((entry) => entry.id === chosenMediaId);
    if (!source) {
      return { status: "ok" };
    }

    await applyItemCover(
      ctx,
      vaultPath,
      vaultId,
      itemId,
      chosenCover.data,
      chosenCover.size,
      { sourceMediaId: chosenMediaId, sourceFilename: source.filename },
    );
    deps.invalidateThumbnailPathCache?.(itemId);
    deps.onVaultPresentationChanged?.({
      vaultId,
      kind: "itemCoverChanged",
      itemId,
      folderPath: folderPathFromItemPath(itemId),
    });
    return { status: "ok" };
  };
}

/** Cancel pending generateCover jobs for one item so a newer preferred cover can win (#875). */
export function cancelPendingGenerateCoversForItem(
  queue: JobQueue,
  vaultId: string,
  itemId: string,
): Promise<number> {
  return queue.cancelPendingByIdempotencyKeyPrefix(
    generateCoverIdempotencyKeyPrefix({ vaultId, itemId }),
  );
}

/** Enqueue only — callers that supersede preferred/clear must cancel first (#875). */
export function enqueueGenerateCover(
  queue: JobQueue,
  payload: GenerateCoverJobPayload,
): Promise<EnqueueResult> {
  return queue.enqueue({
    type: "generateCover",
    payload,
    idempotencyKey: generateCoverIdempotencyKey(payload),
  });
}
