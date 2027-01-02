import { Trash2 } from "lucide-react";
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
import { useI18n } from "../../i18n";
import { MediaContextMenu, mediaContextMenuKind } from "./MediaContextMenu";
import {
  fileTypeLabel,
  isPlayableMediaType,
  NonImageIcon,
} from "./media-gallery-helpers";

interface MediaGalleryListRowProps {
  file: MediaWithPath;
  onRequestDelete: (file: MediaWithPath) => void;
  onPlayMedia?: (file: MediaWithPath) => void;
}

export function MediaGalleryListRow({
  file,
  onRequestDelete,
  onPlayMedia,
}: MediaGalleryListRowProps) {
  const { t } = useI18n();
  const playable = isPlayableMediaType(file.media_type) && onPlayMedia;

  return (
    <MediaContextMenu
      sourcePath={file.absolute_path}
      kind={mediaContextMenuKind(file.media_type)}
      filename={file.filename}
    >
      <Attachment
        orientation="horizontal"
        size="sm"
        state="done"
        className="w-full max-w-none"
      >
        <AttachmentMedia variant="icon">
          <NonImageIcon mediaType={file.media_type} />
        </AttachmentMedia>
        <AttachmentContent>
          <AttachmentTitle>{file.filename}</AttachmentTitle>
          <AttachmentDescription>
            {fileTypeLabel(file.filename, file.media_type)}
          </AttachmentDescription>
        </AttachmentContent>
        <AttachmentActions>
          <AttachmentAction
            aria-label={t("media.deleteFile", { filename: file.filename })}
            onClick={() => onRequestDelete(file)}
          >
            <Trash2 />
          </AttachmentAction>
        </AttachmentActions>
        {playable ? (
          <AttachmentTrigger
            aria-label={t("media.listenFile", { filename: file.filename })}
            onClick={() => onPlayMedia(file)}
          />
        ) : null}
      </Attachment>
    </MediaContextMenu>
  );
}
