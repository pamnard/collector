/**
 * Flatten RichText (string | nested typed nodes | arrays) to markdown inline.
 */
export function formatRichTextToMarkdown(value: unknown): string {
  if (value === null || value === undefined) {
    return "";
  }
  if (typeof value === "string") {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((part) => formatRichTextToMarkdown(part)).join("");
  }
  if (typeof value !== "object") {
    return "";
  }
  const node = value as Record<string, unknown>;
  const type = typeof node.type === "string" ? node.type : "";
  const inner = formatRichTextToMarkdown(node.text);

  switch (type) {
    case "bold":
      return inner ? `**${inner}**` : "";
    case "italic":
      return inner ? `*${inner}*` : "";
    case "underline":
      return inner ? `<u>${inner}</u>` : "";
    case "strikethrough":
      return inner ? `~~${inner}~~` : "";
    case "spoiler":
      return inner ? `||${inner}||` : "";
    case "code":
      return inner ? `\`${inner.replace(/`/g, "\\`")}\`` : "";
    case "url": {
      const url = typeof node.url === "string" ? node.url : "";
      if (!url) {
        return inner;
      }
      const label = inner || url;
      return `[${label.replace(/\\/g, "\\\\").replace(/]/g, "\\]")}](${url})`;
    }
    case "email_address": {
      const email =
        typeof node.email_address === "string" ? node.email_address : inner;
      return email;
    }
    case "phone_number": {
      const phone =
        typeof node.phone_number === "string" ? node.phone_number : inner;
      return phone;
    }
    case "mention":
    case "hashtag":
    case "cashtag":
    case "bot_command":
    case "text_mention":
      return inner;
    case "custom_emoji": {
      const alt =
        typeof node.alternative_text === "string"
          ? node.alternative_text
          : "";
      return alt || inner;
    }
    case "mathematical_expression": {
      const expression =
        typeof node.expression === "string" ? node.expression : "";
      return expression ? `\`${expression}\`` : "";
    }
    default:
      // Unknown wrapper or plain object with nested text — unwrap.
      if ("text" in node) {
        return inner;
      }
      if (typeof node.expression === "string") {
        return node.expression;
      }
      return "";
  }
}
