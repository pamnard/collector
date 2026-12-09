import { X } from "lucide-react";
import { useEffect, useRef } from "react";
import type { OverlayMediaKind } from "../../utils/local-media-playback";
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
    return "Видео";
  }
  if (kind === "audio") {
    return "Аудио";
  }
  return "Изображение";
}

/**
 * Full-viewport overlay for local vault video/audio (native HTML5 controls).
 * No inner card — media fills the available space; X sits on the overlay.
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
    kind === "video" ? (
      <video
        key={src}
        src={src}
        controls
        autoPlay
        onClick={(event) => event.stopPropagation()}
        className="relative z-10 h-full w-full object-contain"
      />
    ) : kind === "audio" ? (
      <audio
        key={src}
        src={src}
        controls
        autoPlay
        onClick={(event) => event.stopPropagation()}
        className="relative z-10 w-full max-w-3xl"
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
        aria-label="Закрыть плеер"
      >
        <X size={24} />
      </button>

      <MediaContextMenu
        sourcePath={sourcePath}
        kind={kind}
        filename={title}
        className="relative z-10 flex max-h-full max-w-full items-center justify-center"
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
