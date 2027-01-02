import { X } from "lucide-react";
import { useEffect, useRef } from "react";
import { t } from "../../i18n";
import type { OverlayMediaKind } from "../../utils/local-media-playback";
import { LocalMediaPlayer } from "./LocalMediaPlayer";
import { MediaContextMenu } from "./MediaContextMenu";

export interface MediaPlayerOverlayProps {
  src: string;
  kind: OverlayMediaKind;
  onClose: () => void;
  title?: string;
  sourcePath?: string;
}

function overlayAriaLabel(kind: OverlayMediaKind, title?: string): string {
  if (title) {
    return title;
  }
  if (kind === "video") {
    return t("media.playerKindVideo");
  }
  if (kind === "audio") {
    return t("media.playerKindAudio");
  }
  return t("media.playerKindImage");
}

function mediaMenuClassName(kind: OverlayMediaKind): string {
  if (kind === "video") {
    return "relative z-10 flex h-full w-full items-center justify-center";
  }
  if (kind === "audio") {
    return "relative z-10 flex w-full max-w-3xl items-center justify-center";
  }
  return "relative z-10 flex max-h-full max-w-full items-center justify-center";
}

/**
 * Full-viewport overlay for local vault video/audio/image.
 * ESC + click on empty backdrop close. Nothing plays while unmounted.
 */
export function MediaPlayerOverlay({
  src,
  kind,
  onClose,
  title,
  sourcePath,
}: MediaPlayerOverlayProps) {
  const menuOpenRef = useRef(false);
  const suppressBackdropCloseRef = useRef(false);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [onClose]);

  const media =
    kind === "video" || kind === "audio" ? (
      <LocalMediaPlayer
        src={src}
        kind={kind}
        title={title}
        sourcePath={sourcePath}
        variant="overlay"
        autoPlay
        className="relative z-10"
      />
    ) : (
      <img
        key={src}
        src={src}
        alt={title ?? ""}
        onClick={(event) => event.stopPropagation()}
        className="relative z-10 max-h-full max-w-full object-contain"
      />
    );

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={overlayAriaLabel(kind, title)}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-4"
      onClick={() => {
        if (menuOpenRef.current || suppressBackdropCloseRef.current) {
          return;
        }
        onClose();
      }}
    >
      <button
        type="button"
        onClick={(event) => {
          event.stopPropagation();
          onClose();
        }}
        className="absolute right-4 top-4 z-20 rounded-lg p-2 text-white/80 transition-colors hover:bg-white/10 hover:text-white"
        aria-label={t("media.closePlayer")}
      >
        <X size={24} />
      </button>

      <MediaContextMenu
        sourcePath={sourcePath}
        kind={kind}
        filename={title}
        className={mediaMenuClassName(kind)}
        onOpenChange={(open) => {
          menuOpenRef.current = open;
          if (!open) {
            // Click that dismissed the menu also hits the backdrop; ignore once.
            suppressBackdropCloseRef.current = true;
            queueMicrotask(() => {
              suppressBackdropCloseRef.current = false;
            });
          }
        }}
      >
        {media}
      </MediaContextMenu>
    </div>
  );
}
