/**
 * Wraps raw Playwright viewport PNG buffers in an Ubuntu Dark (GNOME / Yaru)
 * window frame with soft drop shadow on a transparent canvas, then encodes
 * to WebP via sharp.
 */
import sharp from "sharp";

const TITLEBAR_HEIGHT = 34;
const CANVAS_PAD_X = 28;
const CANVAS_PAD_TOP = 20;
const CANVAS_PAD_BOTTOM = 36;

function escapeHtml(text) {
  return String(text)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function buildUbuntuFrameHtml({ dataUri, width, height, title }) {
  return `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    html, body {
      width: ${width + CANVAS_PAD_X * 2}px;
      height: ${height + TITLEBAR_HEIGHT + CANVAS_PAD_TOP + CANVAS_PAD_BOTTOM}px;
      background: transparent;
      overflow: hidden;
      font-family: Ubuntu, "DejaVu Sans", system-ui, -apple-system, sans-serif;
      -webkit-font-smoothing: antialiased;
    }
    .stage {
      width: 100%;
      height: 100%;
      padding: ${CANVAS_PAD_TOP}px ${CANVAS_PAD_X}px ${CANVAS_PAD_BOTTOM}px;
      display: flex;
      align-items: flex-start;
      justify-content: center;
    }
    .window {
      width: ${width}px;
      border-radius: 12px;
      overflow: hidden;
      background: #1e1e1e;
      border: 1px solid rgba(255, 255, 255, 0.11);
      box-shadow:
        0 24px 56px rgba(0, 0, 0, 0.52),
        0 8px 20px rgba(0, 0, 0, 0.34),
        0 0 0 0.5px rgba(0, 0, 0, 0.65);
    }
    .titlebar {
      height: ${TITLEBAR_HEIGHT}px;
      background: linear-gradient(180deg, #343434 0%, #2c2c2c 100%);
      border-bottom: 1px solid #1b1b1b;
      display: grid;
      grid-template-columns: 112px 1fr 112px;
      align-items: center;
      padding: 0 12px;
      user-select: none;
    }
    .title {
      grid-column: 2;
      text-align: center;
      color: #ededed;
      font-size: 13.5px;
      font-weight: 600;
      letter-spacing: 0.01em;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .controls {
      grid-column: 3;
      display: flex;
      justify-content: flex-end;
      align-items: center;
      gap: 8px;
    }
    .ctrl {
      width: 20px;
      height: 20px;
      border-radius: 999px;
      background: #3e3e3e;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      color: #e6e6e6;
      box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.07);
    }
    .ctrl.close {
      background: #444444;
    }
    .viewport {
      display: block;
      width: ${width}px;
      height: ${height}px;
    }
  </style>
</head>
<body>
  <div class="stage">
    <div class="window">
      <div class="titlebar">
        <div class="title">${escapeHtml(title)}</div>
        <div class="controls" aria-hidden="true">
          <span class="ctrl" title="Minimize">
            <svg width="10" height="10" viewBox="0 0 10 10" fill="none">
              <path d="M2 5.5H8" stroke="currentColor" stroke-width="1.35" stroke-linecap="round"/>
            </svg>
          </span>
          <span class="ctrl" title="Maximize">
            <svg width="10" height="10" viewBox="0 0 10 10" fill="none">
              <rect x="2.2" y="2.2" width="5.6" height="5.6" rx="0.8" stroke="currentColor" stroke-width="1.25"/>
            </svg>
          </span>
          <span class="ctrl close" title="Close">
            <svg width="10" height="10" viewBox="0 0 10 10" fill="none">
              <path d="M2.6 2.6L7.4 7.4M7.4 2.6L2.6 7.4" stroke="currentColor" stroke-width="1.35" stroke-linecap="round"/>
            </svg>
          </span>
        </div>
      </div>
      <img class="viewport" src="${dataUri}" alt="" />
    </div>
  </div>
</body>
</html>`;
}

/**
 * Composites `rawPngBuffer` into an Ubuntu Dark framed WebP at `outWebpPath`.
 * When `cropTopLeft` is provided, crops strictly from the top-left corner of
 * the framed window (preserving the titlebar, rounded corner, and left rail).
 */
export async function composeUbuntuFrame({
  browser,
  rawPngBuffer,
  viewportWidth,
  viewportHeight,
  title = "Collector",
  deviceScaleFactor = 2,
  outWebpPath,
  cropTopLeft = null,
}) {
  const totalWidth = viewportWidth + CANVAS_PAD_X * 2;
  const totalHeight =
    viewportHeight + TITLEBAR_HEIGHT + CANVAS_PAD_TOP + CANVAS_PAD_BOTTOM;

  const context = await browser.newContext({
    viewport: { width: totalWidth, height: totalHeight },
    deviceScaleFactor,
  });

  try {
    const page = await context.newPage();
    const dataUri = `data:image/png;base64,${rawPngBuffer.toString("base64")}`;
    await page.setContent(
      buildUbuntuFrameHtml({
        dataUri,
        width: viewportWidth,
        height: viewportHeight,
        title,
      }),
      { waitUntil: "load" },
    );

    const clip = cropTopLeft
      ? {
          x: 0,
          y: 0,
          width: Math.min(totalWidth, cropTopLeft.width + CANVAS_PAD_X),
          height: Math.min(
            totalHeight,
            cropTopLeft.height + TITLEBAR_HEIGHT + CANVAS_PAD_TOP,
          ),
        }
      : undefined;

    const framedPng = await page.screenshot({
      type: "png",
      omitBackground: true,
      ...(clip ? { clip } : {}),
    });

    await sharp(framedPng)
      .webp({ quality: 90, effort: 5 })
      .toFile(outWebpPath);
  } finally {
    await context.close();
  }
}
