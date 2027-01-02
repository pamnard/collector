/**
 * Downloads 20 curated, open-license (Unsplash License) real photographs via
 * Picsum's Unsplash mirror into `scripts/screenshots/assets/` as optimized
 * WebP files with varied portrait/square/landscape aspect ratios for masonry.
 *
 * Usage:
 *   node scripts/screenshots/fetch-assets.mjs
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ASSETS_DIR = resolve(__dirname, "assets");

// Curated Unsplash photo IDs (via picsum.photos) covering architecture,
// workspace, coffee, camera, books, mountains, interiors, nature, street, food.
const CURATED_PHOTOS = [
  { name: "01-architecture", id: 1031, w: 720, h: 960 },
  { name: "02-desk-setup", id: 1, w: 840, h: 620 },
  { name: "03-cat-window", id: 40, w: 720, h: 900 },
  { name: "04-city-night", id: 274, w: 720, h: 960 },
  { name: "05-coffee-pour", id: 425, w: 840, h: 620 },
  { name: "06-vintage-camera", id: 250, w: 760, h: 760 },
  { name: "07-library-books", id: 24, w: 720, h: 900 },
  { name: "08-mountain-cabin", id: 29, w: 840, h: 600 },
  { name: "09-workspace-code", id: 180, w: 840, h: 580 },
  { name: "10-craft-detail", id: 366, w: 720, h: 920 },
  { name: "11-food-table", id: 292, w: 760, h: 760 },
  { name: "12-minimal-studio", id: 326, w: 720, h: 900 },
  { name: "13-music-analog", id: 145, w: 840, h: 620 },
  { name: "14-interior-light", id: 201, w: 720, h: 940 },
  { name: "15-road-travel", id: 1018, w: 840, h: 620 },
  { name: "16-sunset-bridge", id: 1040, w: 720, h: 920 },
  { name: "17-botanical-green", id: 106, w: 720, h: 880 },
  { name: "18-watch-craft", id: 175, w: 840, h: 600 },
  { name: "19-studio-wide", id: 160, w: 1080, h: 620 },
  { name: "20-editorial-wide", id: 367, w: 1080, h: 620 },
];

async function main() {
  mkdirSync(ASSETS_DIR, { recursive: true });
  const manifest = [];

  await Promise.all(
    CURATED_PHOTOS.map(async (item) => {
      const url = `https://picsum.photos/id/${item.id}/${item.w}/${item.h}.jpg`;
      const res = await fetch(url, { redirect: "follow" });
      if (!res.ok) {
        throw new Error(`Failed ${item.name} (id=${item.id}): HTTP ${res.status}`);
      }
      const buf = Buffer.from(await res.arrayBuffer());
      const outPath = join(ASSETS_DIR, `${item.name}.webp`);
      await sharp(buf)
        .rotate()
        .resize(item.w, item.h, { fit: "cover" })
        .webp({ quality: 86, effort: 5 })
        .toFile(outPath);

      manifest.push({
        name: item.name,
        file: `${item.name}.webp`,
        width: item.w,
        height: item.h,
        picsumId: item.id,
        license: "Unsplash License",
      });
      console.log(`  ✓ ${item.name}.webp (${item.w}x${item.h})`);
    }),
  );

  manifest.sort((a, b) => a.name.localeCompare(b.name));
  writeFileSync(
    join(ASSETS_DIR, "manifest.json"),
    JSON.stringify({ assets: manifest }, null, 2),
  );
  console.log(`\nSaved ${manifest.length}/${CURATED_PHOTOS.length} real photos to ${ASSETS_DIR}`);
}

main().catch((err) => {
  console.error("FAIL:", err instanceof Error ? err.message : err);
  process.exitCode = 1;
});
