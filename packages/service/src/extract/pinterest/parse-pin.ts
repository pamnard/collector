/**
 * Parse Pinterest pin payload fields from HTML / PinResource JSON (#34).
 */

import { asRecord, parseJsonObject } from "../json-unknown.js";
import type { PinterestFetchedMedia, PinterestFetchSuccess } from "./types.js";

type ParsedPinFields = Omit<PinterestFetchSuccess, "sourceUrl">;

const PWS_BFS_MAX_NODES = 5_000;

function asString(value: unknown): string | null {
  if (typeof value !== "string") {
    return null;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function pickLargestImageUrl(images: unknown): string | null {
  const record = asRecord(images);
  if (!record) {
    return null;
  }
  let bestUrl: string | null = null;
  let bestArea = -1;
  for (const value of Object.values(record)) {
    const image = asRecord(value);
    if (!image) {
      continue;
    }
    const url = asString(image.url);
    if (!url) {
      continue;
    }
    const width = typeof image.width === "number" ? image.width : 0;
    const height = typeof image.height === "number" ? image.height : 0;
    const area = width * height;
    if (area >= bestArea) {
      bestArea = area;
      bestUrl = url;
    }
  }
  return bestUrl;
}

function pickBestVideoFromList(videoList: Record<string, unknown>): string | null {
  let bestMp4: string | null = null;
  let bestMp4Width = -1;
  let bestAny: string | null = null;
  let bestAnyWidth = -1;
  for (const value of Object.values(videoList)) {
    const entry = asRecord(value);
    if (!entry) {
      continue;
    }
    const url = asString(entry.url);
    if (!url) {
      continue;
    }
    const width = typeof entry.width === "number" ? entry.width : 0;
    if (!url.toLowerCase().includes(".m3u8") && width >= bestMp4Width) {
      bestMp4Width = width;
      bestMp4 = url;
    }
    if (width >= bestAnyWidth) {
      bestAnyWidth = width;
      bestAny = url;
    }
  }
  return bestMp4 ?? bestAny;
}

function pickVideoFromStoryPinData(storyPinData: unknown): string | null {
  const story = asRecord(storyPinData);
  const pages = Array.isArray(story?.pages) ? story.pages : [];
  for (const page of pages) {
    const pageRec = asRecord(page);
    const blocks = Array.isArray(pageRec?.blocks) ? pageRec.blocks : [];
    for (const block of blocks) {
      const video = asRecord(asRecord(block)?.video);
      const videoList = asRecord(video?.video_list) ?? asRecord(video?.videoList);
      if (!videoList) {
        continue;
      }
      const picked = pickBestVideoFromList(videoList);
      if (picked) {
        return picked;
      }
    }
  }
  return null;
}

function mediaFromPin(pin: Record<string, unknown>): PinterestFetchedMedia[] {
  const videos = asRecord(pin.videos);
  const videoList = videos ? asRecord(videos.video_list) : null;
  if (videoList) {
    const bestVideo = pickBestVideoFromList(videoList);
    // Video XOR image (same as Instagram): poster is not a second attachment.
    if (bestVideo) {
      return [{ kind: "video", url: bestVideo }];
    }
  }

  const storyVideo = pickVideoFromStoryPinData(
    pin.story_pin_data ?? pin.storyPinData,
  );
  if (storyVideo) {
    return [{ kind: "video", url: storyVideo }];
  }

  const images = asRecord(pin.images);
  const orig = images ? asRecord(images.orig) : null;
  const resolvedImage =
    (orig ? asString(orig.url) : null) ?? pickLargestImageUrl(pin.images);
  if (resolvedImage) {
    return [{ kind: "image", url: resolvedImage }];
  }

  return [];
}

function authorFromPin(pin: Record<string, unknown>): string | null {
  const pinner = asRecord(pin.pinner) ?? asRecord(pin.closeup_attribution);
  if (!pinner) {
    return null;
  }
  return asString(pinner.username) ?? asString(pinner.full_name);
}

export function parsePinResourceData(
  data: unknown,
  expectedPinId: string,
): ParsedPinFields | null {
  const root = asRecord(data);
  if (!root) {
    return null;
  }
  const resourceResponse = asRecord(root.resource_response);
  const pin =
    asRecord(resourceResponse?.data) ??
    asRecord(root.data) ??
    asRecord(root);
  if (!pin) {
    return null;
  }

  const idRaw = pin.id ?? pin.pin_id;
  if (idRaw !== undefined && idRaw !== null) {
    const pinId = String(idRaw);
    if (pinId !== expectedPinId) {
      return null;
    }
  }

  const media = mediaFromPin(pin);
  if (media.length === 0) {
    return null;
  }

  return {
    pinId: expectedPinId,
    authorUsername: authorFromPin(pin),
    title: asString(pin.title) ?? asString(pin.grid_title),
    description:
      asString(pin.closeup_unified_description) ??
      asString(pin.description) ??
      null,
    media,
  };
}

/** One-pass HTML pin parse: media fields, explicit SSR 404, or miss. */
export type PinHtmlParseResult =
  | { kind: "ok"; fields: ParsedPinFields }
  | { kind: "not_found" }
  | { kind: "miss" };

/**
 * Extract pin fields / SSR 404 from pin HTML in one pass
 * (`__PWS_INITIAL_PROPS__`, `__PWS_DATA__`, then `v3GetPinQueryv2`).
 * Open Graph is not used for media (or as a pin media fallback).
 */
export function parsePinHtml(
  html: string,
  expectedPinId: string,
): PinHtmlParseResult {
  for (const scriptId of ["__PWS_INITIAL_PROPS__", "__PWS_DATA__"] as const) {
    const payload = extractScriptJsonById(html, scriptId);
    if (!payload) {
      continue;
    }
    const fromPws = interpretPwsPayload(payload, expectedPinId);
    if (fromPws.kind !== "miss") {
      return fromPws;
    }
  }

  return interpretV3GetPinQuery(html, expectedPinId);
}

/** Yield each embedded `v3GetPinQueryv2` object from pin HTML. */
function* eachV3GetPinQuery(
  html: string,
): Generator<{
  query: Record<string, unknown> | null;
  envelope: unknown;
}> {
  const marker = '"v3GetPinQueryv2"';
  let searchFrom = 0;
  while (searchFrom < html.length) {
    const markerAt = html.indexOf(marker, searchFrom);
    if (markerAt < 0) {
      return;
    }
    const objectStart = html.lastIndexOf('{"data":{', markerAt);
    if (objectStart < 0 || objectStart < markerAt - 80) {
      searchFrom = markerAt + marker.length;
      continue;
    }
    const extracted = extractJsonObjectAt(html, objectStart);
    if (!extracted) {
      searchFrom = markerAt + marker.length;
      continue;
    }
    const query = asRecord(
      asRecord(asRecord(extracted.value)?.data)?.v3GetPinQueryv2,
    );
    yield { query, envelope: extracted.value };
    searchFrom = extracted.end;
  }
}

function extractJsonObjectAt(
  text: string,
  start: number,
): { value: unknown; end: number } | null {
  if (text[start] !== "{") {
    return null;
  }
  let depth = 0;
  let inString = false;
  let escape = false;
  for (let i = start; i < text.length; i += 1) {
    const ch = text[i]!;
    if (inString) {
      if (escape) {
        escape = false;
        continue;
      }
      if (ch === "\\") {
        escape = true;
        continue;
      }
      if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
      continue;
    }
    if (ch === "{") {
      depth += 1;
      continue;
    }
    if (ch === "}") {
      depth -= 1;
      if (depth === 0) {
        const slice = text.slice(start, i + 1);
        try {
          return { value: JSON.parse(slice), end: i + 1 };
        } catch (error) {
          if (error instanceof SyntaxError) {
            return null;
          }
          throw error;
        }
      }
    }
  }
  return null;
}

function normalizeGraphqlPinToLegacy(
  pin: Record<string, unknown>,
  expectedPinId: string,
): Record<string, unknown> | null {
  const idRaw = pin.entityId ?? pin.id ?? pin.pin_id;
  if (idRaw !== undefined && idRaw !== null) {
    if (String(idRaw) !== expectedPinId) {
      return null;
    }
  }

  const images: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(pin)) {
    const match = /^images_(.+)$/.exec(key);
    if (!match?.[1]) {
      continue;
    }
    const details = asRecord(value);
    if (!details) {
      continue;
    }
    images[match[1]] = details;
  }

  const title =
    asString(pin.title) ??
    asString(pin.gridTitle) ??
    asString(pin.unauthOnPageTitle) ??
    asString(pin.seoTitle);

  const description =
    asString(pin.closeupUnifiedDescription) ??
    asString(pin.description) ??
    asString(pin.unauthOnPageDescription);

  const pinner = asRecord(pin.pinner);
  const closeupAttribution =
    asRecord(pin.closeupAttribution) ?? asRecord(pin.closeup_attribution);

  const legacy: Record<string, unknown> = {
    id: expectedPinId,
    title: title ?? "",
    grid_title: asString(pin.gridTitle) ?? title ?? "",
    closeup_unified_description: description,
    description,
    pinner: pinner ?? undefined,
    closeup_attribution: closeupAttribution ?? undefined,
    images,
  };

  const videos = normalizeGraphqlVideos(pin.videos);
  if (videos) {
    legacy.videos = videos;
  }

  const storyPinData = pin.story_pin_data ?? pin.storyPinData;
  if (storyPinData !== undefined && storyPinData !== null) {
    legacy.story_pin_data = storyPinData;
  }

  return legacy;
}

function normalizeGraphqlVideos(videos: unknown): Record<string, unknown> | null {
  const record = asRecord(videos);
  if (!record) {
    return null;
  }
  const existingList = asRecord(record.video_list);
  if (existingList) {
    return { video_list: existingList };
  }

  // GraphQL sometimes nests playable URLs under videoList / video_list-like maps.
  const videoList = asRecord(record.videoList);
  if (videoList) {
    return { video_list: videoList };
  }

  return null;
}

function extractScriptJsonById(html: string, scriptId: string): unknown | null {
  const double = html.indexOf(`id="${scriptId}"`);
  const single = double < 0 ? html.indexOf(`id='${scriptId}'`) : double;
  if (single < 0) {
    return null;
  }
  const tagEnd = html.indexOf(">", single);
  if (tagEnd < 0) {
    return null;
  }
  const close = html.indexOf("</script>", tagEnd + 1);
  if (close < 0) {
    return null;
  }
  return parseJsonObject(html.slice(tagEnd + 1, close));
}

function extractReduxState(data: unknown): Record<string, unknown> | null {
  const root = asRecord(data);
  if (!root) {
    return null;
  }
  return (
    asRecord(asRecord(root.props)?.initialReduxState) ??
    asRecord(root.initialReduxState)
  );
}

function pinResourceIs404(
  redux: Record<string, unknown> | null,
  expectedPinId: string,
): boolean {
  const pinResources = asRecord(asRecord(redux?.resources)?.PinResource);
  if (!pinResources) {
    return false;
  }
  const idNeedle = `"${expectedPinId}"`;
  for (const [key, entryRaw] of Object.entries(pinResources)) {
    if (!key.includes(idNeedle)) {
      continue;
    }
    const err = asRecord(asRecord(entryRaw)?.error);
    if (err?.httpStatus === 404) {
      return true;
    }
  }
  return false;
}

function interpretPwsPayload(
  data: unknown,
  expectedPinId: string,
): PinHtmlParseResult {
  const redux = extractReduxState(data);
  // Cheap 404 before BFS — deleted-pin shells often lack pins[id].
  if (pinResourceIs404(redux, expectedPinId)) {
    return { kind: "not_found" };
  }

  const pins = asRecord(redux?.pins);
  const direct = pins ? asRecord(pins[expectedPinId]) : null;
  if (direct) {
    const parsed = parsePinResourceData({ data: direct }, expectedPinId);
    if (parsed) {
      return { kind: "ok", fields: parsed };
    }
  }

  // Bounded fallback when Redux path misses (related pins / alternate shells).
  const queue: unknown[] = [data];
  const seen = new Set<unknown>();
  let visited = 0;
  while (queue.length > 0 && visited < PWS_BFS_MAX_NODES) {
    const current = queue.pop();
    visited += 1;
    if (current === null || current === undefined) {
      continue;
    }
    if (typeof current !== "object") {
      continue;
    }
    if (seen.has(current)) {
      continue;
    }
    seen.add(current);

    const record = asRecord(current);
    if (record) {
      const idRaw = record.id ?? record.pin_id;
      const id =
        typeof idRaw === "string" || typeof idRaw === "number"
          ? String(idRaw)
          : null;
      if (
        id === expectedPinId &&
        (record.images ||
          record.videos ||
          record.story_pin_data ||
          record.storyPinData)
      ) {
        const parsed = parsePinResourceData({ data: record }, expectedPinId);
        if (parsed) {
          return { kind: "ok", fields: parsed };
        }
      }
      for (const value of Object.values(record)) {
        queue.push(value);
      }
      continue;
    }

    if (Array.isArray(current)) {
      for (const value of current) {
        queue.push(value);
      }
    }
  }
  return { kind: "miss" };
}

function interpretV3GetPinQuery(
  html: string,
  expectedPinId: string,
): PinHtmlParseResult {
  for (const { query, envelope } of eachV3GetPinQuery(html)) {
    if (
      query?.__typename === "PinNotFound" ||
      query?.__isError === "PinNotFound"
    ) {
      // Require the expected id in the Relay envelope — stray PinNotFound
      // for another pin must not short-circuit this pin's PinResource layer.
      if (JSON.stringify(envelope).includes(expectedPinId)) {
        return { kind: "not_found" };
      }
      continue;
    }
    const pin = asRecord(query?.data);
    if (!pin) {
      continue;
    }
    const legacy = normalizeGraphqlPinToLegacy(pin, expectedPinId);
    if (!legacy) {
      continue;
    }
    const parsed = parsePinResourceData({ data: legacy }, expectedPinId);
    if (parsed) {
      return { kind: "ok", fields: parsed };
    }
  }
  return { kind: "miss" };
}

export function toFetchSuccess(
  fields: ParsedPinFields,
  sourceUrl: string,
): PinterestFetchSuccess {
  return {
    sourceUrl,
    ...fields,
  };
}
