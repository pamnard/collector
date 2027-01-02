import { useEffect, useState } from "react";
import { Play, Star, Trash2 } from "lucide-react";
import type { MediaWithPath } from "@collector/core";
import {
  Attachment,
  AttachmentAction,
  AttachmentActions,
  AttachmentContent,
  AttachmentDescription,
  AttachmentMedia,
  AttachmentTitle,
  AttachmentTrigger,
} from "@/components/ui/attachment";
import { toDisplayAssetSrc } from "../../utils/asset-src";
import { useI18n } from "../../i18n";
import { MediaContextMenu, mediaContextMenuKind } from "./MediaContextMenu";
import { fileTypeLabel, NonImageIcon } from "./media-gallery-helpers";

interface MediaGalleryVisualTileProps {
  file: MediaWithPath;
  coverSrc: string | null;
  coverBusy: boolean;
  onSetCover: (mediaId: string) => void;
  onRequestDelete: (file: MediaWithPath) => void;
  onPlayMedia?: (file: MediaWithPath) => void;
}

export function MediaGalleryVisualTile({
  file,
  coverSrc,
  coverBusy,
  onSetCover,
  onRequestDelete,
  onPlayMedia,
}: MediaGalleryVisualTileProps) {
  const { t } = useI18n();
  const isVideo = file.media_type === "video";
  const src = toDisplayAssetSrc(file.absolute_path);
  const [imgFailed, setImgFailed] = useState(false);
  const [posterFailed, setPosterFailed] = useState(false);

  useEffect(() => {
    setImgFailed(false);
    setPosterFailed(false);
  }, [src, coverSrc]);

  return (
    <MediaContextMenu
      sourcePath={file.absolute_path}
      kind={mediaContextMenuKind(file.media_type)}
      filename={file.filename}
    >
      <Attachment
        orientation="vertical"
        size="default"
        state="done"
        className="min-w-0"
      >
        <AttachmentMedia variant="image" className="aspect-square w-full!">
          {isVideo ? (
            <>
              {coverSrc && !posterFailed ? (
                <img
                  src={coverSrc}
                  alt=""
                  onError={() => setPosterFailed(true)}
                />
              ) : (
                <video
                  src={`${src}#t=0.1`}
                  muted
                  preload="metadata"
                  playsInline
                  aria-hidden
                />
              )}
              <span className="pointer-events-none absolute inset-0 z-[1] flex items-center justify-center">
                <span className="flex size-8 items-center justify-center rounded-full bg-black/65 text-white shadow-sm">
                  <Play
                    className="ml-px size-4 fill-current"
                    strokeWidth={0}
                  />
                </span>
              </span>
            </>
          ) : imgFailed ? (
            <span className="flex h-full w-full items-center justify-center text-neutral-500 dark:text-neutral-400">
              <NonImageIcon mediaType={file.media_type} />
            </span>
          ) : (
            <img src={src} alt="" onError={() => setImgFailed(true)} />
          )}
        </AttachmentMedia>
        <AttachmentContent>
          <AttachmentTitle>{file.filename}</AttachmentTitle>
          <AttachmentDescription>
            {fileTypeLabel(file.filename, file.media_type)}
          </AttachmentDescription>
        </AttachmentContent>
        <AttachmentActions className="opacity-0 transition-opacity group-hover/attachment:opacity-100 group-focus-within/attachment:opacity-100">
          <AttachmentAction
            aria-label={t("media.setAsCoverFile", { filename: file.filename })}
            title={t("media.setAsCover")}
            disabled={coverBusy}
            onClick={() => onSetCover(file.id)}
          >
            <Star />
          </AttachmentAction>
          <AttachmentAction
            aria-label={t("media.deleteFile", { filename: file.filename })}
            onClick={() => onRequestDelete(file)}
          >
            <Trash2 />
          </AttachmentAction>
        </AttachmentActions>
        {isVideo && onPlayMedia ? (
          <AttachmentTrigger
            aria-label={t("media.watchFile", { filename: file.filename })}
            onClick={() => onPlayMedia(file)}
          />
        ) : null}
      </Attachment>
    </MediaContextMenu>
  );
}
