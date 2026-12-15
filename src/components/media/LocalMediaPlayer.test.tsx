import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AlertBusProvider, useAlertEntries } from "../alerts/AlertBusProvider";
import { LocalMediaPlayer } from "./LocalMediaPlayer";

const openVaultMediaInDefaultApp = vi.fn();

vi.mock("../../lib/desktop-media-actions", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../../lib/desktop-media-actions")>();
  return {
    ...actual,
    openVaultMediaInDefaultApp: (...args: unknown[]) =>
      openVaultMediaInDefaultApp(...args),
  };
});

vi.mock("@/components/ui/slider", () => ({
  Slider: (props: {
    "aria-label"?: string;
    value?: number[];
    onValueChange?: (value: number[]) => void;
  }) => (
    <input
      type="range"
      aria-label={props["aria-label"]}
      value={props.value?.[0] ?? 0}
      onChange={(event) =>
        props.onValueChange?.([Number(event.currentTarget.value)])
      }
    />
  ),
}));

vi.mock("@/components/ui/dropdown-menu", () => {
  const React = require("react") as typeof import("react");
  return {
    DropdownMenu: ({ children }: { children: React.ReactNode }) =>
      React.createElement("div", null, children),
    DropdownMenuTrigger: ({ children }: { children: React.ReactNode }) =>
      React.createElement("button", { type: "button" }, children),
    DropdownMenuContent: ({ children }: { children: React.ReactNode }) =>
      React.createElement("div", null, children),
    DropdownMenuItem: ({
      children,
      onClick,
    }: {
      children: React.ReactNode;
      onClick?: () => void;
    }) =>
      React.createElement("button", { type: "button", onClick }, children),
  };
});

function AlertProbe() {
  const entries = useAlertEntries();
  return (
    <div data-testid="alert-probe">
      {entries.map((entry) => (
        <div key={entry.id} data-alert-id={entry.id}>
          {entry.message}
        </div>
      ))}
    </div>
  );
}

function markVideoReady(video: HTMLVideoElement) {
  Object.defineProperty(video, "readyState", {
    configurable: true,
    get: () => HTMLMediaElement.HAVE_FUTURE_DATA,
  });
  Object.defineProperty(video, "duration", {
    configurable: true,
    get: () => 120,
  });
}

describe("LocalMediaPlayer", () => {
  afterEach(() => {
    cleanup();
  });

  beforeEach(() => {
    openVaultMediaInDefaultApp.mockReset();
  });

  it("renders custom controls without native video controls", () => {
    render(
      <AlertBusProvider>
        <LocalMediaPlayer
          src="http://127.0.0.1/clip.mp4"
          kind="video"
          variant="overlay"
          autoPlay={false}
          sourcePath="/vault/clip.mp4"
        />
      </AlertBusProvider>,
    );
    const video = document.querySelector("video");
    expect(video).toBeTruthy();
    expect(video?.hasAttribute("controls")).toBe(false);
    expect(screen.getAllByLabelText("Смотреть").length).toBeGreaterThanOrEqual(
      1,
    );
    expect(screen.getByLabelText("Перемотка")).toBeTruthy();
    expect(screen.getByLabelText("Громкость")).toBeTruthy();
  });

  it("shows center play button while paused and hides it while playing", async () => {
    const play = vi.fn().mockResolvedValue(undefined);
    render(
      <AlertBusProvider>
        <LocalMediaPlayer
          src="http://127.0.0.1/clip.mp4"
          kind="video"
          variant="overlay"
          autoPlay={false}
        />
      </AlertBusProvider>,
    );
    const video = document.querySelector("video");
    expect(video).toBeTruthy();
    if (!video) {
      throw new Error("video missing");
    }
    markVideoReady(video);
    video.play = play;
    Object.defineProperty(video, "paused", {
      configurable: true,
      get: () => true,
    });

    expect(screen.getByTestId("media-center-play")).toBeTruthy();

    fireEvent.click(screen.getByTestId("media-center-play"));
    await waitFor(() => {
      expect(play).toHaveBeenCalled();
    });
    fireEvent.play(video);
    await waitFor(() => {
      expect(screen.queryByTestId("media-center-play")).toBeNull();
    });
  });

  it("toggles play via control button", async () => {
    const play = vi.fn().mockResolvedValue(undefined);
    const pause = vi.fn();
    render(
      <AlertBusProvider>
        <LocalMediaPlayer
          src="http://127.0.0.1/clip.mp4"
          kind="video"
          variant="overlay"
          autoPlay={false}
        />
      </AlertBusProvider>,
    );
    const video = document.querySelector("video");
    expect(video).toBeTruthy();
    if (!video) {
      throw new Error("video missing");
    }
    markVideoReady(video);
    video.play = play;
    video.pause = pause;
    Object.defineProperty(video, "paused", {
      configurable: true,
      get: () => true,
    });
    fireEvent.click(screen.getAllByLabelText("Смотреть")[0]!);
    await waitFor(() => {
      expect(play).toHaveBeenCalled();
    });
  });

  it("pushes AlertStack entry on media error", async () => {
    render(
      <AlertBusProvider>
        <AlertProbe />
        <LocalMediaPlayer
          src="http://127.0.0.1/broken.mp4"
          kind="video"
          variant="overlay"
          autoPlay={false}
          sourcePath="/vault/broken.mp4"
        />
      </AlertBusProvider>,
    );
    const video = document.querySelector("video");
    expect(video).toBeTruthy();
    if (!video) {
      throw new Error("video missing");
    }
    Object.defineProperty(video, "error", {
      configurable: true,
      get: () => ({ code: 4, message: "decode failed" }),
    });
    fireEvent.error(video);
    await waitFor(() => {
      expect(screen.getByTestId("alert-probe").textContent).toContain(
        "Не удалось воспроизвести видео",
      );
    });
    expect(
      screen.getByText("Открыть в программе по умолчанию"),
    ).toBeTruthy();
  });

  it("does not push AlertStack when play() is aborted by a remount", async () => {
    const play = vi.fn().mockRejectedValue(
      Object.assign(new Error("The operation was aborted."), {
        name: "AbortError",
      }),
    );
    render(
      <AlertBusProvider>
        <AlertProbe />
        <LocalMediaPlayer
          src="http://127.0.0.1/clip.mp4"
          kind="video"
          variant="overlay"
          autoPlay={false}
        />
      </AlertBusProvider>,
    );
    const video = document.querySelector("video");
    expect(video).toBeTruthy();
    if (!video) {
      throw new Error("video missing");
    }
    markVideoReady(video);
    video.play = play;
    Object.defineProperty(video, "paused", {
      configurable: true,
      get: () => true,
    });
    fireEvent.click(screen.getByTestId("media-center-play"));
    await waitFor(() => {
      expect(play).toHaveBeenCalled();
    });
    expect(screen.getByTestId("alert-probe").textContent).toBe("");
  });

  it("handles Space hotkey in overlay mode", async () => {
    const play = vi.fn().mockResolvedValue(undefined);
    render(
      <AlertBusProvider>
        <LocalMediaPlayer
          src="http://127.0.0.1/clip.mp4"
          kind="video"
          variant="overlay"
          autoPlay={false}
        />
      </AlertBusProvider>,
    );
    const video = document.querySelector("video");
    expect(video).toBeTruthy();
    if (!video) {
      throw new Error("video missing");
    }
    markVideoReady(video);
    video.play = play;
    Object.defineProperty(video, "paused", {
      configurable: true,
      get: () => true,
    });
    fireEvent.keyDown(window, { key: " " });
    await waitFor(() => {
      expect(play).toHaveBeenCalled();
    });
  });
});
