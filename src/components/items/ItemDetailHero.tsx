import { FoldVertical, Play, UnfoldVertical } from "lucide-react";
import { useEffect, useState } from "react";
import type { ItemFile } from "@collector/shared";
import type { ItemHeroMedia } from "@collector/api";
import { useDetailHeroExpanded } from "../../hooks/useDetailHeroExpanded";
import { useI18n } from "../../i18n";
import { imageDisplaySlotById } from "../../lib/image-slot-fit";
import { resolveLocalVaultMediaPath } from "../../lib/desktop-media-actions";
import { getUiSession } from "../../services/collector-client";
import {
  buildDerivedImageAttrs,
  type DerivedImageAttrs,
} from "../../utils/derived-image-src";
import { MediaContextMenu } from "../media/MediaContextMenu";
import { AspectRatio } from "../ui/aspect-ratio";
import { Button } from "../ui/button";
import { itemDetailHeroImgClassName } from "./item-detail-hero-media";

interface ItemDetailHeroProps {
  item: ItemFile;
  onPlayLocalVideo?: () => void;
}

const HERO_SLOT_CSS_WIDTH_PX = imageDisplaySlotById("detail-hero").cssWidthPx;

/** Cover / first gallery media as detail page header. Renders nothing if none. */
export function ItemDetailHero({
  item,
  onPlayLocalVideo,
}: ItemDetailHeroProps) {
  const { t } = useI18n();
  const [hero, setHero] = useState<ItemHeroMedia | null>(null);
  const [displayAttrs, setDisplayAttrs] = useState<DerivedImageAttrs | null>(
    null,
  );
  const [imgFailed, setImgFailed] = useState(false);
  const { expanded, setExpanded } = useDetailHeroExpanded();
  const canPlayLocalVideo =
    Boolean(onPlayLocalVideo) && hero?.kind === "video";

  useEffect(() => {
    let cancelled = false;
    setHero(null);
    setDisplayAttrs(null);
    setImgFailed(false);

    void getUiSession()
      .thumbnails.resolveItemHeroMedia(item)
      .catch(() => null)
      .then((media) => {
        if (cancelled || !media) {
          return;
        }
        setHero(media);
        if (media.displayPath) {
          setDisplayAttrs(
            buildDerivedImageAttrs({
              displayPath: media.displayPath,
              slotCssWidthPx: HERO_SLOT_CSS_WIDTH_PX,
            }),
          );
        }
      });

    return () => {
      cancelled = true;
    };
  }, [item.id, item.thumbnail, item.updated_at]);

  const hasRenderableImage = Boolean(displayAttrs?.src) && !imgFailed;

  if (!hero || (!hasRenderableImage && hero.kind !== "video")) {
    return null;
  }

  const menuSourcePath = resolveLocalVaultMediaPath(
    hero.kind === "image"
      ? (hero.displayPath ?? hero.filePath)
      : hero.filePath,
  );
  const menuKind = hero.kind === "video" ? "video" : "image";

  const heroImage =
    hasRenderableImage && displayAttrs ? (
      expanded ? (
        <img
          src={displayAttrs.src}
          srcSet={displayAttrs.srcSet}
          sizes={displayAttrs.sizes}
          alt=""
          onError={() => setImgFailed(true)}
          className={itemDetailHeroImgClassName(true)}
        />
      ) : (
        <AspectRatio ratio={16 / 9}>
          <img
            src={displayAttrs.src}
            srcSet={displayAttrs.srcSet}
            sizes={displayAttrs.sizes}
            alt=""
            onError={() => setImgFailed(true)}
            className={itemDetailHeroImgClassName(false)}
          />
        </AspectRatio>
      )
    ) : (
      <AspectRatio ratio={16 / 9}>
        <div className="absolute inset-0 rounded-lg bg-neutral-900" />
      </AspectRatio>
    );

  return (
    <div className="min-w-0">
      <div className="group relative mx-auto w-full max-w-[900px]">
        <MediaContextMenu sourcePath={menuSourcePath} kind={menuKind}>
          {heroImage}
        </MediaContextMenu>
        <Button
          type="button"
          variant="secondary"
          size="icon-sm"
          aria-label={expanded ? t("item.hero.collapse") : t("item.hero.expand")}
          onClick={() => setExpanded(!expanded)}
          className="absolute top-2 right-2 z-10 bg-black/55 text-white opacity-100 shadow-sm hover:bg-black/70 hover:text-white [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover:opacity-100 [@media(hover:hover)]:focus-visible:opacity-100"
        >
          {expanded ? <FoldVertical /> : <UnfoldVertical />}
        </Button>
        {canPlayLocalVideo && (
          <button
            type="button"
            aria-label={t("item.hero.watchVideo")}
            onClick={onPlayLocalVideo}
            className="absolute left-1/2 top-1/2 flex size-14 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-black/65 text-white shadow-lg backdrop-blur-xs transition-transform hover:scale-105 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-indigo-400"
          >
            <Play size={28} fill="currentColor" className="ml-0.5" />
          </button>
        )}
      </div>
    </div>
  );
}
