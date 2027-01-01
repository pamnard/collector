/**
 * Out-of-process sharp worker (#1016).
 *
 * Isolates native libvips / librsvg / pangocairo / fontconfig execution in a
 * disposable child OS process so unexpected, malformed, or decoder-hostile
 * payloads (SVG or any other format) can never crash the Collector domain host.
 */

import { stat } from "node:fs/promises";
import { createRequire } from "node:module";

if (typeof process.send !== "function") {
  throw new Error("node-sharp-worker must be spawned with an IPC channel");
}

const require = createRequire(import.meta.url);
const sharp = require("sharp");

// Bound native memory retention across large vaults and imports.
sharp.cache(false);

/** ~16384x16384 ceiling against SVG / raster decompression bombs. */
const LIMIT_INPUT_PIXELS = 268_402_689;

/**
 * @param {unknown} err
 * @param {boolean} decodeStage
 * @returns {{ message: string, name: string, code?: string, isDecodeError: boolean, stack?: string }}
 */
function serializeError(err, decodeStage) {
  if (err instanceof Error) {
    const code =
      typeof /** @type {NodeJS.ErrnoException} */ (err).code === "string"
        ? /** @type {NodeJS.ErrnoException} */ (err).code
        : undefined;
    return {
      message: err.message,
      name: err.name,
      ...(code !== undefined ? { code } : {}),
      isDecodeError: decodeStage,
      ...(typeof err.stack === "string" ? { stack: err.stack } : {}),
    };
  }
  return {
    message: String(err),
    name: "Error",
    isDecodeError: decodeStage,
  };
}

/**
 * @param {Record<string, unknown>} response
 */
function reply(response) {
  if (typeof process.send === "function" && process.connected) {
    process.send(response);
  }
}

/**
 * Ensure regular file exists before handing path to libvips so ENOENT/EISDIR
 * preserve standard POSIX errno codes instead of becoming generic vips errors.
 * @param {string} sourcePath
 */
async function ensureReadableFile(sourcePath) {
  const fileStat = await stat(sourcePath);
  if (!fileStat.isFile()) {
    const err = /** @type {NodeJS.ErrnoException} */ (
      new Error(`Not a regular file: ${sourcePath}`)
    );
    err.code = "EISDIR";
    throw err;
  }
}

/**
 * @param {Buffer | string} input
 * @param {number} maxEdge
 * @param {number} quality
 */
async function encodeCoverWebp(input, maxEdge, quality) {
  return sharp(input, { limitInputPixels: LIMIT_INPUT_PIXELS })
    .rotate()
    .resize({
      width: maxEdge,
      height: maxEdge,
      fit: "inside",
      withoutEnlargement: true,
    })
    .webp({ quality })
    .toBuffer({ resolveWithObject: true });
}

/**
 * @param {unknown} raw
 */
async function handleMessage(raw) {
  const msg = /** @type {Record<string, any>} */ (raw);
  const id = msg?.id;
  if (typeof id !== "number") {
    return;
  }

  let decodeStage = false;
  try {
    switch (msg.op) {
      case "coverFromBuffer": {
        const input = Buffer.from(String(msg.dataBase64 ?? ""), "base64");
        decodeStage = true;
        const { data, info } = await encodeCoverWebp(
          input,
          Number(msg.maxEdge),
          Number(msg.quality),
        );
        reply({
          id,
          ok: true,
          result: {
            dataBase64: data.toString("base64"),
            width: info.width,
            height: info.height,
          },
        });
        return;
      }
      case "coverFromPath": {
        const sourcePath = String(msg.sourcePath);
        await ensureReadableFile(sourcePath);
        decodeStage = true;
        const { data, info } = await encodeCoverWebp(
          sourcePath,
          Number(msg.maxEdge),
          Number(msg.quality),
        );
        reply({
          id,
          ok: true,
          result: {
            dataBase64: data.toString("base64"),
            width: info.width,
            height: info.height,
          },
        });
        return;
      }
      case "deriveWebp": {
        const sourcePath = String(msg.sourcePath);
        await ensureReadableFile(sourcePath);
        decodeStage = true;
        const data = await sharp(sourcePath, {
          limitInputPixels: LIMIT_INPUT_PIXELS,
        })
          .rotate()
          .resize({
            width: Number(msg.width),
            withoutEnlargement: true,
          })
          .webp({ quality: Number(msg.quality) })
          .toBuffer();
        reply({
          id,
          ok: true,
          result: {
            dataBase64: data.toString("base64"),
          },
        });
        return;
      }
      case "metadata": {
        const sourcePath = String(msg.sourcePath);
        await ensureReadableFile(sourcePath);
        decodeStage = true;
        const meta = await sharp(sourcePath, {
          limitInputPixels: LIMIT_INPUT_PIXELS,
        }).metadata();
        reply({
          id,
          ok: true,
          result: {
            format: meta.format ?? null,
            width: meta.width ?? null,
            height: meta.height ?? null,
          },
        });
        return;
      }
      default:
        throw new Error(`Unknown sharp worker op: ${String(msg.op)}`);
    }
  } catch (err) {
    reply({ id, ok: false, error: serializeError(err, decodeStage) });
  }
}

process.on("message", (msg) => {
  void handleMessage(msg);
});
