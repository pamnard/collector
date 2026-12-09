import type {
  TelegramFileAttachment,
  TelegramPhotoSize,
} from "./telegram-bot-api/types.js";

/** Same shape as telegram-map `TelegramDownloadTarget` (kept local to avoid cycles). */
export interface RichMessageDownloadTarget {
  fileId: string;
  fileSize?: number;
  defaultName: string;
  kind: string;
}

/** Inbound RichMessage (Message.rich_message). */
export interface TelegramRichMessage {
  blocks: TelegramRichBlock[];
  is_rtl?: boolean;
}

/** Loose block shape — Bot API adds block kinds over time. */
export type TelegramRichBlock = {
  type: string;
  text?: unknown;
  size?: number;
  language?: string;
  expression?: string;
  items?: TelegramRichListItem[];
  caption?: { text?: unknown };
  photo?: TelegramPhotoSize[];
  video?: TelegramFileAttachment;
  animation?: TelegramFileAttachment;
  audio?: TelegramFileAttachment;
  document?: TelegramFileAttachment;
  voice_note?: TelegramFileAttachment;
  cells?: Array<{ text?: unknown }>;
  rows?: Array<{ cells?: Array<{ text?: unknown }> }>;
  blocks?: TelegramRichBlock[];
};

export interface TelegramRichListItem {
  label?: string;
  blocks?: TelegramRichBlock[];
  has_checkbox?: true;
  is_checked?: true;
}
