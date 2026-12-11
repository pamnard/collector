/**
 * Max video height from duration — long clips stay at 480p (no lower).
 */

export type YoutubeMaxHeight = 720 | 480;

/** Inclusive one-hour boundary (seconds). */
export const YOUTUBE_DURATION_720_MAX_SECONDS = 3600;

/**
 * ≤1 hour → 720; longer → 480 (never below).
 */
export function youtubeMaxHeightForDurationSeconds(
  durationSeconds: number,
): YoutubeMaxHeight {
  if (!Number.isFinite(durationSeconds) || durationSeconds < 0) {
    throw new Error(
      `YouTube duration refused: expected non-negative finite seconds, got ${durationSeconds}`,
    );
  }
  return durationSeconds <= YOUTUBE_DURATION_720_MAX_SECONDS ? 720 : 480;
}

/**
 * Prefer H.264/MP4 (+ AAC) so Linux WebKitGTK can play in-app.
 * AV1/VP9 WebM often wins bare `bv*` and fails in the desktop shell.
 * Fall back to unrestricted height-capped streams only if MP4 is absent.
 */
export function youtubeFormatForMaxHeight(height: YoutubeMaxHeight): string {
  return [
    `bv*[height<=${height}][ext=mp4][vcodec^=avc1]+ba[ext=m4a]/b[height<=${height}][ext=mp4]`,
    `bv*[height<=${height}][ext=mp4]+ba[ext=m4a]/b[height<=${height}][ext=mp4]`,
    `bv*[height<=${height}]+ba/b[height<=${height}]`,
  ].join("/");
}
