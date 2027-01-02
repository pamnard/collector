import {
  ExternalLink,
  Maximize2,
  Minimize2,
  Pause,
  Play,
  Volume2,
  VolumeX,
} from "lucide-react";
import { useCallback, useEffect } from "react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Slider } from "@/components/ui/slider";
import { Spinner } from "@/components/ui/spinner";
import { useAlerts } from "../alerts/AlertBusProvider";
import { openVaultMediaInDefaultApp } from "../../lib/desktop-media-actions";
import { isEditableTarget } from "../../lib/desktop-context-menu-guard";
import type { PlayableMediaKind } from "../../utils/local-media-playback";
import { t } from "../../i18n";
import {
  PLAYBACK_RATES,
  formatMediaTime,
  useLocalMediaPlayer,
  type PlaybackRate,
} from "./use-local-media-player";

export const MEDIA_PLAYBACK_ERROR_ALERT_ID = "media-playback-error";

export type LocalMediaPlayerProps = {
  src: string;
  kind: PlayableMediaKind;
  title?: string;
  sourcePath?: string;
  /** Overlay: fill parent and autoplay. Inline: sit in markdown flow. */
  variant?: "overlay" | "inline";
  autoPlay?: boolean;
  className?: string;
};

function playbackErrorMessage(
  kind: PlayableMediaKind,
  sourcePath: string | undefined,
  onOpenExternal: (() => void) | undefined,
) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span>
        {kind === "video"
          ? t("media.videoPlayError")
          : t("media.audioPlayError")}
      </span>
      {onOpenExternal && sourcePath ? (
        <button
          type="button"
          onClick={onOpenExternal}
          className="rounded-lg border border-red-500/40 px-3 py-1 hover:bg-red-500/10 transition-colors"
        >
          {t("media.openInDefaultApp")}
        </button>
      ) : null}
    </div>
  );
}

function isHotkeyBlockedTarget(target: EventTarget | null): boolean {
  if (isEditableTarget(target)) {
    return true;
  }
  if (!(target instanceof Element)) {
    return false;
  }
  return Boolean(
    target.closest("button, a, [role='button'], [role='menuitem'], [role='slider']"),
  );
}

/**
 * In-app vault media player with a single control chrome across platforms.
 * Does not use native HTML5 `controls` (WebKitGTK strip is incomplete).
 */
export function LocalMediaPlayer({
  src,
  kind,
  title,
  sourcePath,
  variant = "overlay",
  autoPlay,
  className,
}: LocalMediaPlayerProps) {
  const alerts = useAlerts();
  const isOverlay = variant === "overlay";
  const shouldAutoPlay = autoPlay ?? isOverlay;

  const pushPlaybackError = useCallback(
    (detail: string) => {
      alerts.upsert(MEDIA_PLAYBACK_ERROR_ALERT_ID, {
        tone: "danger",
        dismissible: true,
        detail,
        message: playbackErrorMessage(
          kind,
          sourcePath,
          sourcePath
            ? () => {
                void openVaultMediaInDefaultApp(alerts, sourcePath);
              }
            : undefined,
        ),
      });
    },
    [alerts, kind, sourcePath],
  );

  const clearPlaybackError = useCallback(() => {
    alerts.dismiss(MEDIA_PLAYBACK_ERROR_ALERT_ID);
  }, [alerts]);

  const {
    containerRef,
    playing,
    muted,
    volume,
    currentTime,
    duration,
    rate,
    waiting,
    isFullscreen,
    controlsVisible,
    togglePlay,
    seekTo,
    skipBy,
    setVolume,
    toggleMute,
    setRate,
    toggleFullscreen,
    revealControls,
    setMediaElement,
  } = useLocalMediaPlayer({
    autoPlay: shouldAutoPlay,
    onError: pushPlaybackError,
    onPlaying: clearPlaybackError,
  });

  useEffect(() => {
    clearPlaybackError();
  }, [src, clearPlaybackError]);

  useEffect(() => {
    if (!isOverlay) {
      return;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (isHotkeyBlockedTarget(event.target)) {
        return;
      }
      if (event.key === " " || event.key === "k" || event.key === "K") {
        event.preventDefault();
        togglePlay();
        return;
      }
      if (event.key === "ArrowLeft") {
        event.preventDefault();
        skipBy(-5);
        return;
      }
      if (event.key === "ArrowRight") {
        event.preventDefault();
        skipBy(5);
        return;
      }
      if (event.key === "m" || event.key === "M") {
        event.preventDefault();
        toggleMute();
        return;
      }
      if (event.key === "f" || event.key === "F") {
        event.preventDefault();
        toggleFullscreen();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [isOverlay, skipBy, toggleFullscreen, toggleMute, togglePlay]);

  const controlsHidden = isOverlay && !controlsVisible && playing;

  const controls = (
    <div
      className={cn(
        "flex w-full flex-col gap-2 rounded-lg bg-black/70 p-3 text-white backdrop-blur-sm transition-opacity",
        controlsHidden
          ? "pointer-events-none opacity-0"
          : "pointer-events-auto opacity-100",
      )}
      onClick={(event) => event.stopPropagation()}
      onMouseMove={revealControls}
    >
      <Slider
        aria-label={t("media.seekAria")}
        min={0}
        max={Math.max(duration, 0.1)}
        step={0.1}
        value={[currentTime]}
        onValueChange={(value) => {
          const next = Array.isArray(value) ? value[0] : value;
          if (typeof next === "number") {
            seekTo(next);
          }
        }}
        className="w-full"
      />
      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label={playing ? t("media.pauseAria") : t("media.playAria")}
          className="text-white hover:bg-white/10 hover:text-white"
          onClick={togglePlay}
        >
          {playing ? <Pause size={16} /> : <Play size={16} />}
        </Button>
        <span className="min-w-[7rem] text-sm tabular-nums text-white/90">
          {formatMediaTime(currentTime)} / {formatMediaTime(duration)}
        </span>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label={
            muted || volume === 0
              ? t("media.unmuteAria")
              : t("media.muteAria")
          }
          className="text-white hover:bg-white/10 hover:text-white"
          onClick={toggleMute}
        >
          {muted || volume === 0 ? <VolumeX size={16} /> : <Volume2 size={16} />}
        </Button>
        <Slider
          aria-label={t("media.volumeAria")}
          min={0}
          max={1}
          step={0.01}
          value={[muted ? 0 : volume]}
          onValueChange={(value) => {
            const next = Array.isArray(value) ? value[0] : value;
            if (typeof next === "number") {
              setVolume(next);
            }
          }}
          className="w-24"
        />
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <Button
                type="button"
                variant="ghost"
                className="h-8 px-2 text-sm text-white hover:bg-white/10 hover:text-white"
              />
            }
          >
            {rate}x
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {PLAYBACK_RATES.map((nextRate: PlaybackRate) => (
              <DropdownMenuItem
                key={nextRate}
                onClick={() => setRate(nextRate)}
              >
                {nextRate}x
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
        {sourcePath ? (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label={t("media.openInDefaultApp")}
            className="text-white hover:bg-white/10 hover:text-white"
            onClick={() => {
              void openVaultMediaInDefaultApp(alerts, sourcePath);
            }}
          >
            <ExternalLink size={16} />
          </Button>
        ) : null}
        {kind === "video" ? (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label={
              isFullscreen ? t("media.exitFullscreen") : t("media.fullscreen")
            }
            className="ml-auto text-white hover:bg-white/10 hover:text-white"
            onClick={toggleFullscreen}
          >
            {isFullscreen ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
          </Button>
        ) : null}
      </div>
    </div>
  );

  if (kind === "audio") {
    return (
      <div
        ref={containerRef}
        className={cn(
          "relative w-full max-w-3xl rounded-lg border border-white/10 bg-neutral-950 p-4 text-white",
          className,
        )}
        onMouseMove={revealControls}
      >
        <audio
          key={src}
          ref={setMediaElement}
          src={src}
          preload={isOverlay ? "auto" : "metadata"}
          playsInline
          className="hidden"
        />
        {title ? (
          <p className="mb-3 truncate text-sm font-medium text-white/90">
            {title}
          </p>
        ) : null}
        {waiting ? (
          <div className="mb-2 flex justify-center">
            <Spinner className="size-5 text-white" />
          </div>
        ) : null}
        {controls}
      </div>
    );
  }

  return (
    <div
      ref={containerRef}
      className={cn(
        "relative flex items-center justify-center bg-black",
        isOverlay ? "h-full w-full" : "aspect-video w-full max-w-full",
        className,
      )}
      onMouseMove={revealControls}
    >
      <video
        key={src}
        ref={setMediaElement}
        src={src}
        playsInline
        preload={isOverlay ? "auto" : "metadata"}
        className={cn(
          "object-contain",
          isOverlay ? "h-full w-full" : "h-auto max-h-[70vh] w-full",
        )}
        onClick={(event) => {
          event.stopPropagation();
          togglePlay();
        }}
        onDoubleClick={(event) => {
          event.stopPropagation();
          toggleFullscreen();
        }}
      />
      {waiting ? (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
          <Spinner className="size-8 text-white" />
        </div>
      ) : null}
      {!playing && !waiting ? (
        <button
          type="button"
          data-testid="media-center-play"
          aria-label={t("media.playAria")}
          className="absolute left-1/2 top-1/2 z-[1] flex size-16 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-black/65 text-white shadow-lg transition-colors hover:bg-black/80"
          onClick={(event) => {
            event.stopPropagation();
            togglePlay();
          }}
        >
          <Play size={28} className="ml-0.5" />
        </button>
      ) : null}
      <div
        className={cn(
          "absolute inset-x-0 bottom-0 z-[2] p-3",
          isOverlay ? "" : "p-2",
        )}
      >
        {controls}
      </div>
    </div>
  );
}
