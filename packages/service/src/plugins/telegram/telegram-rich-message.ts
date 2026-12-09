/**
 * Flatten Bot API 10.1+ inbound `rich_message` into markdown + media targets.
 * User clients paste formatted text as `rich_message` with no `text`/`caption`.
 */

import type { TelegramPhotoSize } from "./telegram-bot-api/types.js";
import { formatRichBlockToMarkdown } from "./telegram-rich-block-markdown.js";
import type {
  RichMessageDownloadTarget,
  TelegramRichBlock,
  TelegramRichMessage,
} from "./telegram-rich-types.js";

export type {
  RichMessageDownloadTarget,
  TelegramRichBlock,
  TelegramRichListItem,
  TelegramRichMessage,
} from "./telegram-rich-types.js";
export { formatRichTextToMarkdown } from "./telegram-rich-text.js";

export function formatRichMessageToMarkdown(
  rich: TelegramRichMessage | null | undefined,
): string | undefined {
  if (!rich || !Array.isArray(rich.blocks) || rich.blocks.length === 0) {
    return undefined;
  }
  const parts = rich.blocks
    .map((block) => formatRichBlockToMarkdown(block).trim())
    .filter((part) => part.length > 0);
  if (parts.length === 0) {
    return undefined;
  }
  return parts.join("\n\n");
}

export function richMessageHasText(
  rich: TelegramRichMessage | null | undefined,
): boolean {
  const markdown = formatRichMessageToMarkdown(rich);
  return Boolean(markdown && markdown.trim().length > 0);
}

export function richMessageHasMedia(
  rich: TelegramRichMessage | null | undefined,
): boolean {
  if (!rich?.blocks) {
    return false;
  }
  for (const block of rich.blocks) {
    if (block.type === "photo" && block.photo && block.photo.length > 0) {
      return true;
    }
    if (block.type === "video" && block.video?.file_id) {
      return true;
    }
    if (block.type === "animation" && block.animation?.file_id) {
      return true;
    }
    if (block.type === "audio" && block.audio?.file_id) {
      return true;
    }
    if (block.type === "document" && block.document?.file_id) {
      return true;
    }
    if (block.type === "voice_note" && block.voice_note?.file_id) {
      return true;
    }
    if (block.blocks && richMessageHasMedia({ blocks: block.blocks })) {
      return true;
    }
    if (block.items) {
      for (const item of block.items) {
        if (
          item.blocks &&
          richMessageHasMedia({ blocks: item.blocks })
        ) {
          return true;
        }
      }
    }
  }
  return false;
}

function largestPhoto(photos: TelegramPhotoSize[]): TelegramPhotoSize {
  let best = photos[0]!;
  for (const size of photos) {
    if ((size.file_size ?? 0) >= (best.file_size ?? 0)) {
      best = size;
    }
  }
  return best;
}

function pushBlockMediaTargets(
  block: TelegramRichBlock,
  targets: RichMessageDownloadTarget[],
): void {
  if (block.type === "photo" && block.photo && block.photo.length > 0) {
    const best = largestPhoto(block.photo);
    targets.push({
      fileId: best.file_id,
      fileSize: best.file_size,
      defaultName: "photo.jpg",
      kind: "photo",
    });
  }
  if (block.type === "video" && block.video?.file_id) {
    targets.push({
      fileId: block.video.file_id,
      fileSize: block.video.file_size,
      defaultName: block.video.file_name?.trim() || "video.mp4",
      kind: "video",
    });
  }
  if (block.type === "animation" && block.animation?.file_id) {
    targets.push({
      fileId: block.animation.file_id,
      fileSize: block.animation.file_size,
      defaultName: block.animation.file_name?.trim() || "animation.mp4",
      kind: "animation",
    });
  }
  if (block.type === "document" && block.document?.file_id) {
    targets.push({
      fileId: block.document.file_id,
      fileSize: block.document.file_size,
      defaultName: block.document.file_name?.trim() || "document.bin",
      kind: "document",
    });
  }
  if (block.type === "audio" && block.audio?.file_id) {
    targets.push({
      fileId: block.audio.file_id,
      fileSize: block.audio.file_size,
      defaultName: block.audio.file_name?.trim() || "audio.mp3",
      kind: "audio",
    });
  }
  if (block.type === "voice_note" && block.voice_note?.file_id) {
    targets.push({
      fileId: block.voice_note.file_id,
      fileSize: block.voice_note.file_size,
      defaultName: "voice.ogg",
      kind: "voice",
    });
  }
  for (const child of block.blocks ?? []) {
    pushBlockMediaTargets(child, targets);
  }
  for (const item of block.items ?? []) {
    for (const child of item.blocks ?? []) {
      pushBlockMediaTargets(child, targets);
    }
  }
}

export function listRichMessageDownloadTargets(
  rich: TelegramRichMessage | null | undefined,
): RichMessageDownloadTarget[] {
  if (!rich?.blocks) {
    return [];
  }
  const targets: RichMessageDownloadTarget[] = [];
  for (const block of rich.blocks) {
    pushBlockMediaTargets(block, targets);
  }
  return targets;
}
