import { readFile } from "node:fs/promises";
import { basename, isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";

export function mimeForFilename(filename: string): string {
  const ext = filename.split(".").pop()?.toLowerCase() ?? "";
  switch (ext) {
    case "png":
      return "image/png";
    case "jpg":
    case "jpeg":
      return "image/jpeg";
    case "gif":
      return "image/gif";
    case "webp":
      return "image/webp";
    case "svg":
      return "image/svg+xml";
    case "avif":
      return "image/avif";
    default:
      return "application/octet-stream";
  }
}

export function toDataUri(bytes: Uint8Array, mime: string): string {
  return `data:${mime};base64,${Buffer.from(bytes).toString("base64")}`;
}

export async function readDataUri(absolutePath: string): Promise<string> {
  const bytes = new Uint8Array(await readFile(absolutePath));
  return toDataUri(bytes, mimeForFilename(basename(absolutePath)));
}

export function resolveVaultRelativePath(vaultPath: string, src: string): string {
  if (src.startsWith("data:") || isAbsolute(src)) {
    return src;
  }
  if (src.startsWith("file://")) {
    return fileURLToPath(src);
  }
  return join(vaultPath, src.replace(/^\.\//, ""));
}
