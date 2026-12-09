import { formatRichTextToMarkdown } from "./telegram-rich-text.js";
import type {
  TelegramRichBlock,
  TelegramRichListItem,
} from "./telegram-rich-types.js";

function asRichText(value: unknown): unknown {
  return value;
}

function formatListItem(item: TelegramRichListItem): string {
  const label = item.label?.trim() || "-";
  const checkbox =
    item.has_checkbox === true
      ? item.is_checked === true
        ? "[x] "
        : "[ ] "
      : "";
  const body = (item.blocks ?? [])
    .map((block) => formatRichBlockToMarkdown(block).trim())
    .filter((line) => line.length > 0)
    .join("\n");
  if (!body) {
    return `${label} ${checkbox}`.trimEnd();
  }
  const [first, ...rest] = body.split("\n");
  const head = `${label} ${checkbox}${first}`.replace(/\s+/g, " ").trimEnd();
  if (rest.length === 0) {
    return head;
  }
  return [head, ...rest.map((line) => `  ${line}`)].join("\n");
}

export function formatRichBlockToMarkdown(block: TelegramRichBlock): string {
  switch (block.type) {
    case "paragraph":
    case "footer":
      return formatRichTextToMarkdown(asRichText(block.text));
    case "heading": {
      const level = Math.min(6, Math.max(1, block.size ?? 1));
      const hashes = "#".repeat(level);
      const text = formatRichTextToMarkdown(asRichText(block.text)).trim();
      return text ? `${hashes} ${text}` : "";
    }
    case "pre": {
      const lang = block.language?.trim() ?? "";
      const text = formatRichTextToMarkdown(asRichText(block.text));
      return `\`\`\`${lang}\n${text}\n\`\`\``;
    }
    case "divider":
      return "---";
    case "mathematical_expression": {
      const expression = block.expression?.trim() ?? "";
      return expression ? `\`\`\`\n${expression}\n\`\`\`` : "";
    }
    case "list": {
      const items = block.items ?? [];
      return items.map((item) => formatListItem(item)).join("\n");
    }
    case "blockquote":
    case "expandable_blockquote":
    case "pullquote": {
      const nested = (block.blocks ?? [])
        .map((child) => formatRichBlockToMarkdown(child).trim())
        .filter(Boolean)
        .join("\n");
      const fromText = formatRichTextToMarkdown(asRichText(block.text)).trim();
      const body = nested || fromText;
      if (!body) {
        return "";
      }
      return body
        .split("\n")
        .map((line) => `> ${line}`)
        .join("\n");
    }
    case "details": {
      const nested = (block.blocks ?? [])
        .map((child) => formatRichBlockToMarkdown(child).trim())
        .filter(Boolean)
        .join("\n\n");
      return nested;
    }
    case "table": {
      const rows = block.rows ?? [];
      if (rows.length === 0 && block.cells) {
        return block.cells
          .map((cell) => formatRichTextToMarkdown(asRichText(cell.text)).trim())
          .filter(Boolean)
          .join(" | ");
      }
      const lines: string[] = [];
      rows.forEach((row, rowIndex) => {
        const cells = (row.cells ?? []).map((cell) =>
          formatRichTextToMarkdown(asRichText(cell.text)).trim() || " ",
        );
        lines.push(`| ${cells.join(" | ")} |`);
        if (rowIndex === 0) {
          lines.push(`| ${cells.map(() => "---").join(" | ")} |`);
        }
      });
      return lines.join("\n");
    }
    case "photo":
    case "video":
    case "animation":
    case "audio":
    case "document":
    case "voice_note": {
      const caption = formatRichTextToMarkdown(
        asRichText(block.caption?.text),
      ).trim();
      return caption;
    }
    case "anchor":
    case "buttons":
    case "collage":
    case "slideshow":
    case "map":
    case "thinking":
      return "";
    default: {
      // Unknown block: try nested blocks / text so future kinds still import.
      const nested = (block.blocks ?? [])
        .map((child) => formatRichBlockToMarkdown(child).trim())
        .filter(Boolean)
        .join("\n\n");
      if (nested) {
        return nested;
      }
      return formatRichTextToMarkdown(asRichText(block.text)).trim();
    }
  }
}
