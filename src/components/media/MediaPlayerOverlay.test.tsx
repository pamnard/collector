import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AlertBusProvider } from "../alerts/AlertBusProvider";
import { MediaPlayerOverlay } from "./MediaPlayerOverlay";

vi.mock("./LocalMediaPlayer", () => ({
  LocalMediaPlayer: (props: {
    kind: string;
    className?: string;
    src: string;
  }) => (
    <div
      data-testid={`local-player-${props.kind}`}
      data-src={props.src}
      className={props.className}
    />
  ),
  MEDIA_PLAYBACK_ERROR_ALERT_ID: "media-playback-error",
}));

vi.mock("./MediaContextMenu", () => {
  const React = require("react") as typeof import("react");
  return {
    MediaContextMenu: ({
      children,
      className,
    }: {
      children: React.ReactNode;
      className?: string;
    }) => React.createElement("div", { "data-testid": "menu-wrap", className }, children),
  };
});

describe("MediaPlayerOverlay", () => {
  afterEach(() => {
    cleanup();
  });

  it("uses full-size menu wrapper for video so the player is not 300x150", () => {
    render(
      <AlertBusProvider>
        <MediaPlayerOverlay
          src="http://127.0.0.1/media/file?path=a.mp4"
          kind="video"
          onClose={() => undefined}
          title="clip.mp4"
          sourcePath="/vault/clip.mp4"
        />
      </AlertBusProvider>,
    );
    const wrap = screen.getByTestId("menu-wrap");
    expect(wrap.className).toContain("h-full");
    expect(wrap.className).toContain("w-full");
    expect(screen.getByTestId("local-player-video")).toBeTruthy();
  });

  it("uses max-w-3xl wrapper for audio", () => {
    render(
      <AlertBusProvider>
        <MediaPlayerOverlay
          src="http://127.0.0.1/media/file?path=a.mp3"
          kind="audio"
          onClose={() => undefined}
        />
      </AlertBusProvider>,
    );
    const wrap = screen.getByTestId("menu-wrap");
    expect(wrap.className).toContain("max-w-3xl");
    expect(wrap.className).not.toContain("h-full");
  });

  it("closes on Escape and backdrop click", () => {
    const onClose = vi.fn();
    render(
      <AlertBusProvider>
        <MediaPlayerOverlay
          src="http://127.0.0.1/x.png"
          kind="image"
          onClose={onClose}
        />
      </AlertBusProvider>,
    );
    fireEvent.keyDown(window, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("dialog"));
    expect(onClose).toHaveBeenCalledTimes(2);
  });
});
