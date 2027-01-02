import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import type { MediaWithPath } from "@collector/core";
import {
  useAlerts,
  useDismissAlertsOnUnmount,
} from "../components/alerts/AlertBusProvider";
import { MoveItemDialog } from "../components/folders/MoveItemDialog";
import { ItemDetailAside } from "../components/items/ItemDetailAside";
import { ItemDetailInlineEditor } from "../components/items/ItemDetailInlineEditor";
import { ItemDetailViewBody } from "../components/items/ItemDetailViewBody";
import { ItemExtractDialog } from "../components/items/ItemExtractDialog";
import { ItemRenameDialog } from "../components/items/ItemRenameDialog";
import { useShell } from "../components/layout/AppLayout";
import { MediaOverlayProvider } from "../components/media/MediaOverlayContext";
import {
  MEDIA_PLAYBACK_ERROR_ALERT_ID,
} from "../components/media/LocalMediaPlayer";
import { MediaPlayerOverlay } from "../components/media/MediaPlayerOverlay";
import { ConfirmDialog } from "../components/ui/confirm-dialog";
import { Spinner } from "../components/ui/spinner";
import { useFolderTree } from "../hooks/useFolderTree";
import { t } from "../i18n";
import { useItemDetail } from "../hooks/useItemDetail";
import { useItemDetailChrome } from "../hooks/useItemDetailChrome";
import { useMediaPlayerOverlay } from "../hooks/useMediaPlayerOverlay";
import {
  ITEM_IMPORT_BUSY_ID,
  ITEM_IMPORT_ERROR_ID,
  ITEM_LINT_BUSY_ID,
  ITEM_LINT_ERROR_ID,
  ITEM_MOVE_BUSY_ID,
  ITEM_MOVE_ERROR_ID,
  ITEM_RENAME_BUSY_ID,
  ITEM_RENAME_ERROR_ID,
  moveItemToFolder,
  renameItemTitle,
} from "../lib/item-actions";
import { articleTocForView } from "../lib/markdown/article-toc";
import { errorMessage } from "../services/runtime-error";
import type { PlayableMediaKind } from "../utils/local-media-playback";

const MEDIA_PLAY_OPEN_ERROR_ID = "item-detail-media-play-open";

const ItemDetailSourceEditor = lazy(() =>
  import("../components/items/ItemDetailSourceEditor").then((m) => ({
    default: m.ItemDetailSourceEditor,
  })),
);

export function ItemDetailPage() {
  const navigate = useNavigate();
  const { vaultRevision } = useShell();
  const detail = useItemDetail();
  const {
    id,
    item,
    knownTitle,
    content,
    formValues,
    setFormValues,
    sourceText,
    setSourceText,
    mode,
    isFormMode,
    isSourceMode,
    isSaving,
    isDeleting,
    error,
    switchToView,
    switchToForm,
    switchToSource,
    handleConfirmDelete,
    handleItemUpdated,
  } = detail;

  // Warm markdown chunk in parallel with getItemById (not after content).
  useEffect(() => {
    void import("../components/content/MarkdownContent");
  }, []);

  const {
    deleteConfirmOpen,
    setDeleteConfirmOpen,
    renameOpen,
    setRenameOpen,
    moveOpen,
    setMoveOpen,
    importOpen,
    setImportOpen,
    importCandidates,
    importBusy,
    confirmImport,
  } = useItemDetailChrome({
    itemId: id ?? "",
    item,
    formReady: item !== null && formValues !== null,
    error,
    mode,
    isSaving,
    isDeleting,
    onView: switchToView,
    onForm: switchToForm,
    onSource: switchToSource,
    onLinted: () => {
      handleItemUpdated();
    },
    onImported: () => {
      handleItemUpdated();
    },
  });

  const folders = useFolderTree(vaultRevision, { enabled: moveOpen });

  const alerts = useAlerts();
  useDismissAlertsOnUnmount([
    ITEM_RENAME_BUSY_ID,
    ITEM_RENAME_ERROR_ID,
    ITEM_MOVE_BUSY_ID,
    ITEM_MOVE_ERROR_ID,
    ITEM_LINT_BUSY_ID,
    ITEM_LINT_ERROR_ID,
    ITEM_IMPORT_BUSY_ID,
    ITEM_IMPORT_ERROR_ID,
    MEDIA_PLAY_OPEN_ERROR_ID,
    MEDIA_PLAYBACK_ERROR_ALERT_ID,
  ]);
  const [isRenaming, setIsRenaming] = useState(false);
  const {
    session: mediaPlayerSession,
    openItemMedia,
    openMediaRef,
    openImageSrc,
    close: closeMediaPlayer,
  } = useMediaPlayerOverlay();

  const handleConfirmRename = useCallback(
    async (nextTitle: string) => {
      if (!item) {
        return;
      }
      setIsRenaming(true);
      try {
        const updated = await renameItemTitle(alerts, item.id, nextTitle);
        if (updated === undefined) {
          return;
        }
        setRenameOpen(false);
        handleItemUpdated();
      } finally {
        setIsRenaming(false);
      }
    },
    [alerts, handleItemUpdated, item, setRenameOpen],
  );

  const handleConfirmMove = useCallback(
    async (folderPath: string) => {
      if (!item) {
        return;
      }
      const updated = await moveItemToFolder(alerts, item.id, folderPath);
      if (updated === undefined) {
        return;
      }
      setMoveOpen(false);
      if (updated.id !== item.id) {
        navigate(`/item/${updated.id}`, { replace: true });
        return;
      }
      handleItemUpdated();
    },
    [alerts, handleItemUpdated, item, navigate, setMoveOpen],
  );

  const handlePlayHeroVideo = useCallback(() => {
    if (!item) {
      return;
    }
    alerts.dismiss(MEDIA_PLAY_OPEN_ERROR_ID);
    void openItemMedia(item.id, "video").catch((err: unknown) => {
      const message = errorMessage(err);
      console.error("[ItemDetailPage] hero video open failed", {
        itemId: item.id,
        message,
      });
      alerts.upsert(MEDIA_PLAY_OPEN_ERROR_ID, {
        tone: "danger",
        dismissible: true,
        message: t("item.openVideoError"),
        detail: message,
      });
    });
  }, [alerts, item, openItemMedia]);

  const handlePlayGalleryMedia = useCallback(
    (file: MediaWithPath) => {
      if (file.media_type !== "video" && file.media_type !== "audio") {
        throw new Error(`Media is not playable: ${file.media_type}`);
      }
      alerts.dismiss(MEDIA_PLAY_OPEN_ERROR_ID);
      openMediaRef(
        {
          path: file.absolute_path,
          kind: file.media_type as PlayableMediaKind,
        },
        file.filename,
      );
    },
    [alerts, openMediaRef],
  );

  const tocItems = useMemo(
    () => articleTocForView(mode, content),
    [mode, content],
  );

  const aside = item ? (
    <ItemDetailAside
      item={item}
      onUpdated={handleItemUpdated}
      onPlayMedia={handlePlayGalleryMedia}
      tocItems={tocItems}
    />
  ) : null;

  return (
    <div className="@container w-full pb-4 md:pb-8">
      <ConfirmDialog
        open={deleteConfirmOpen}
        onOpenChange={setDeleteConfirmOpen}
        title={item?.title.trim() || t("item.fallbackTitle")}
        description={t("item.deleteConfirm")}
        busy={isDeleting}
        onConfirm={handleConfirmDelete}
      />

      <ItemRenameDialog
        open={renameOpen}
        currentTitle={item?.title ?? ""}
        busy={isRenaming}
        onOpenChange={setRenameOpen}
        onConfirm={(nextTitle) => {
          void handleConfirmRename(nextTitle);
        }}
      />

      <ItemExtractDialog
        open={importOpen}
        candidates={importCandidates}
        busy={importBusy}
        onOpenChange={setImportOpen}
        onConfirm={(candidate) => {
          void confirmImport(candidate);
        }}
      />

      {item ? (
        <MoveItemDialog
          open={moveOpen}
          itemId={item.id}
          itemLabel={item.title.trim() || item.id}
          currentFolderPath={item.folder_path}
          tree={folders}
          onOpenChange={setMoveOpen}
          onConfirm={(folderPath) => {
            void handleConfirmMove(folderPath);
          }}
        />
      ) : null}

      {error ? null : item ? (
        <MediaOverlayProvider openImage={openImageSrc}>
          <article className="grid grid-cols-1 gap-6 @[1100px]:grid-cols-12 @[1100px]:items-start @[1100px]:gap-8">
          {mode === "view" ? (
            <ItemDetailViewBody
              item={item}
              content={content}
              aside={aside}
              onPlayLocalVideo={handlePlayHeroVideo}
            />
          ) : (
            <>
              {isFormMode && formValues ? (
                <div className="min-w-0 @[1100px]:col-span-9">
                  <div className="mx-auto w-full max-w-[900px]">
                    <ItemDetailInlineEditor
                      values={formValues}
                      onChange={setFormValues}
                    />
                  </div>
                </div>
              ) : isSourceMode && sourceText !== null ? (
                <div className="min-w-0 @[1100px]:col-span-9">
                  <div className="mx-auto w-full max-w-[900px]">
                    <Suspense
                      fallback={
                        <div className="flex min-h-48 items-center justify-center">
                          <Spinner className="size-5" />
                        </div>
                      }
                    >
                      <ItemDetailSourceEditor
                        value={sourceText}
                        onChange={setSourceText}
                        withFrontmatter
                        ariaLabel={t("item.sourceMarkdownAria")}
                      />
                    </Suspense>
                  </div>
                </div>
              ) : null}
              {aside}
            </>
          )}
          </article>
        </MediaOverlayProvider>
      ) : !error && knownTitle !== null ? (
        <article className="grid grid-cols-1 gap-6 @[1100px]:grid-cols-12 @[1100px]:items-start @[1100px]:gap-8">
          <div className="flex min-w-0 flex-col gap-6 @[1100px]:col-span-9">
            <header className="min-w-0">
              <div className="mx-auto w-full max-w-[900px]">
                <h1 className="text-3xl font-bold tracking-tight leading-normal">
                  {knownTitle.trim() || t("item.untitledFallback")}
                </h1>
              </div>
            </header>
          </div>
        </article>
      ) : null}

      {mediaPlayerSession && (
        <MediaPlayerOverlay
          src={mediaPlayerSession.src}
          kind={mediaPlayerSession.kind}
          title={mediaPlayerSession.title}
          sourcePath={mediaPlayerSession.sourcePath}
          onClose={closeMediaPlayer}
        />
      )}
    </div>
  );
}
