import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  formatMediaTime,
  isMediaReadyToPlay,
  isMediaReadyToSeek,
  isPlayAbortError,
  isPlayNotAllowedError,
  useLocalMediaPlayer,
} from "./use-local-media-player";

function attachVideo(
  result: { current: ReturnType<typeof useLocalMediaPlayer> },
  options?: { readyState?: number; duration?: number; paused?: boolean },
) {
  const video = document.createElement("video");
  const readyState = options?.readyState ?? HTMLMediaElement.HAVE_NOTHING;
  const duration = options?.duration ?? Number.NaN;
  let paused = options?.paused ?? true;
  Object.defineProperty(video, "readyState", {
    configurable: true,
    get: () => readyState,
  });
  Object.defineProperty(video, "duration", {
    configurable: true,
    get: () => duration,
  });
  Object.defineProperty(video, "paused", {
    configurable: true,
    get: () => paused,
  });
  video.play = vi.fn(async () => {
    paused = false;
    video.dispatchEvent(new Event("play"));
  });
  video.pause = vi.fn(() => {
    paused = true;
    video.dispatchEvent(new Event("pause"));
  });
  act(() => {
    result.current.setMediaElement(video);
  });
  return video;
}

afterEach(() => {
  cleanup();
});

describe("formatMediaTime", () => {
  it("formats seconds and hours", () => {
    expect(formatMediaTime(0)).toBe("0:00");
    expect(formatMediaTime(65)).toBe("1:05");
    expect(formatMediaTime(3661)).toBe("1:01:01");
    expect(formatMediaTime(Number.NaN)).toBe("0:00");
  });
});

describe("isPlayAbortError", () => {
  it("treats AbortError / aborted play as non-fatal", () => {
    const abort = Object.assign(new Error("The operation was aborted."), {
      name: "AbortError",
    });
    expect(isPlayAbortError(abort)).toBe(true);
    expect(isPlayAbortError(new Error("The operation was aborted."))).toBe(
      true,
    );
    expect(
      isPlayAbortError(
        new Error(
          "The play() request was interrupted because the media was removed from the document.",
        ),
      ),
    ).toBe(true);
    expect(isPlayAbortError(new Error("decode failed"))).toBe(false);
  });
});

describe("readiness helpers", () => {
  it("gates play and seek on readyState", () => {
    const video = document.createElement("video");
    Object.defineProperty(video, "readyState", {
      configurable: true,
      get: () => HTMLMediaElement.HAVE_NOTHING,
    });
    Object.defineProperty(video, "duration", {
      configurable: true,
      get: () => Number.NaN,
    });
    expect(isMediaReadyToPlay(video)).toBe(false);
    expect(isMediaReadyToSeek(video)).toBe(false);

    Object.defineProperty(video, "readyState", {
      configurable: true,
      get: () => HTMLMediaElement.HAVE_METADATA,
    });
    Object.defineProperty(video, "duration", {
      configurable: true,
      get: () => 42,
    });
    expect(isMediaReadyToPlay(video)).toBe(false);
    expect(isMediaReadyToSeek(video)).toBe(true);

    Object.defineProperty(video, "readyState", {
      configurable: true,
      get: () => HTMLMediaElement.HAVE_FUTURE_DATA,
    });
    expect(isMediaReadyToPlay(video)).toBe(true);
  });

  it("detects NotAllowedError", () => {
    expect(
      isPlayNotAllowedError(
        Object.assign(new Error("autoplay blocked"), {
          name: "NotAllowedError",
        }),
      ),
    ).toBe(true);
    expect(isPlayNotAllowedError(new Error("other"))).toBe(false);
  });
});

describe("useLocalMediaPlayer", () => {
  it("defers manual play until canplay when readyState is HAVE_NOTHING", async () => {
    const { result } = renderHook(() =>
      useLocalMediaPlayer({ autoPlay: false }),
    );
    const video = attachVideo(result, {
      readyState: HTMLMediaElement.HAVE_NOTHING,
    });

    act(() => {
      result.current.togglePlay();
    });
    expect(video.play).not.toHaveBeenCalled();
    expect(result.current.waiting).toBe(true);

    Object.defineProperty(video, "readyState", {
      configurable: true,
      get: () => HTMLMediaElement.HAVE_FUTURE_DATA,
    });
    act(() => {
      video.dispatchEvent(new Event("canplay"));
    });
    await waitFor(() => {
      expect(video.play).toHaveBeenCalledTimes(1);
    });
  });

  it("cancels deferred play on second toggle while waiting", async () => {
    const { result } = renderHook(() =>
      useLocalMediaPlayer({ autoPlay: false }),
    );
    const video = attachVideo(result, {
      readyState: HTMLMediaElement.HAVE_NOTHING,
    });

    act(() => {
      result.current.togglePlay();
    });
    expect(result.current.waiting).toBe(true);

    act(() => {
      result.current.togglePlay();
    });
    expect(result.current.waiting).toBe(false);
    expect(video.play).not.toHaveBeenCalled();

    Object.defineProperty(video, "readyState", {
      configurable: true,
      get: () => HTMLMediaElement.HAVE_FUTURE_DATA,
    });
    act(() => {
      video.dispatchEvent(new Event("canplay"));
    });
    expect(video.play).not.toHaveBeenCalled();
  });

  it("ignores seekTo before HAVE_METADATA", () => {
    const { result } = renderHook(() =>
      useLocalMediaPlayer({ autoPlay: false }),
    );
    const video = attachVideo(result, {
      readyState: HTMLMediaElement.HAVE_NOTHING,
      duration: Number.NaN,
    });
    const setCurrentTime = vi.fn();
    Object.defineProperty(video, "currentTime", {
      configurable: true,
      get: () => 0,
      set: setCurrentTime,
    });

    act(() => {
      result.current.seekTo(12);
    });
    expect(setCurrentTime).not.toHaveBeenCalled();
  });

  it("autoPlay survives effect rebind before canplay", async () => {
    const { result, rerender } = renderHook(
      ({ autoPlay }) => useLocalMediaPlayer({ autoPlay }),
      { initialProps: { autoPlay: true } },
    );
    const video = attachVideo(result, {
      readyState: HTMLMediaElement.HAVE_NOTHING,
    });
    expect(video.play).not.toHaveBeenCalled();
    expect(result.current.waiting).toBe(true);

    // Force media effect rebind (same element, new epoch path via muted toggle is not enough —
    // re-render with same autoPlay still keeps mediaEpoch; call setMediaElement again after null).
    act(() => {
      result.current.setMediaElement(null);
    });
    act(() => {
      result.current.setMediaElement(video);
    });
    rerender({ autoPlay: true });

    expect(video.play).not.toHaveBeenCalled();

    Object.defineProperty(video, "readyState", {
      configurable: true,
      get: () => HTMLMediaElement.HAVE_FUTURE_DATA,
    });
    act(() => {
      video.dispatchEvent(new Event("canplay"));
    });
    await waitFor(() => {
      expect(video.play).toHaveBeenCalledTimes(1);
    });
  });

  it("does not report NotAllowedError from play()", async () => {
    const onError = vi.fn();
    const { result } = renderHook(() =>
      useLocalMediaPlayer({ autoPlay: false, onError }),
    );
    const video = attachVideo(result, {
      readyState: HTMLMediaElement.HAVE_FUTURE_DATA,
    });
    video.play = vi.fn(async () => {
      throw Object.assign(new Error("autoplay blocked"), {
        name: "NotAllowedError",
      });
    });

    act(() => {
      result.current.togglePlay();
    });
    await waitFor(() => {
      expect(video.play).toHaveBeenCalled();
    });
    expect(onError).not.toHaveBeenCalled();
  });

  it("clears waiting after AbortError so play can be retried", async () => {
    const { result } = renderHook(() =>
      useLocalMediaPlayer({ autoPlay: false }),
    );
    const video = attachVideo(result, {
      readyState: HTMLMediaElement.HAVE_FUTURE_DATA,
    });
    video.play = vi.fn(async () => {
      throw Object.assign(new Error("The operation was aborted."), {
        name: "AbortError",
      });
    });

    act(() => {
      result.current.togglePlay();
    });
    await waitFor(() => {
      expect(video.play).toHaveBeenCalledTimes(1);
    });
    await waitFor(() => {
      expect(result.current.waiting).toBe(false);
    });

    video.play = vi.fn(async () => {
      video.dispatchEvent(new Event("play"));
    });
    act(() => {
      result.current.togglePlay();
    });
    await waitFor(() => {
      expect(video.play).toHaveBeenCalledTimes(1);
    });
  });

  it("does not let a stale play finally clear playInFlight for a newer element", async () => {
    const { result } = renderHook(() =>
      useLocalMediaPlayer({ autoPlay: false }),
    );
    const first = attachVideo(result, {
      readyState: HTMLMediaElement.HAVE_FUTURE_DATA,
    });
    let resolveFirst!: () => void;
    first.play = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveFirst = resolve;
        }),
    );

    act(() => {
      result.current.togglePlay();
    });
    expect(first.play).toHaveBeenCalledTimes(1);

    act(() => {
      result.current.setMediaElement(null);
    });
    const second = attachVideo(result, {
      readyState: HTMLMediaElement.HAVE_FUTURE_DATA,
    });
    let resolveSecond!: () => void;
    second.play = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveSecond = resolve;
        }),
    );

    act(() => {
      result.current.togglePlay();
    });
    expect(second.play).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveFirst();
      await Promise.resolve();
    });

    // Stale finally must not unlock a second concurrent play() on the new element.
    act(() => {
      result.current.togglePlay();
    });
    expect(second.play).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveSecond();
      second.dispatchEvent(new Event("play"));
      await Promise.resolve();
    });
  });

  it("hydrates duration when metadata is already available at bind", async () => {
    const { result } = renderHook(() =>
      useLocalMediaPlayer({ autoPlay: false }),
    );
    attachVideo(result, {
      readyState: HTMLMediaElement.HAVE_METADATA,
      duration: 95,
    });
    await waitFor(() => {
      expect(result.current.duration).toBe(95);
    });
  });
});
