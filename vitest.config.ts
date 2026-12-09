import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import path from "node:path";

/**
 * Root UI regression tests (RTL + jsdom).
 * Most lib suites stay on `node --test`; this file also runs lib tests that
 * need Vite resolve (extensionless imports / package aliases).
 */
export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
      "@collector/shared": path.resolve(
        __dirname,
        "packages/shared/src/index.ts",
      ),
      "@collector/api": path.resolve(__dirname, "packages/api/src/index.ts"),
      "@collector/core": path.resolve(__dirname, "packages/core/src/index.ts"),
    },
    conditions: ["@collector/source"],
  },
  test: {
    environment: "jsdom",
    include: [
      "src/**/*.test.tsx",
      "src/lib/related-semantic-items.test.ts",
      "src/lib/resolve-drop-target-folder.test.ts",
      "src/lib/desktop-context-menu-guard.test.ts",
      "src/lib/desktop-media-actions.test.ts",
      "src/hooks/item-leaving-after-delete.test.ts",
      "src/hooks/item-detail/item-detail-load.test.ts",
      "src/hooks/item-detail/reset-item-detail-edit-session.test.ts",
      "src/components/layout/item-chrome/map-domain-to-actions.test.ts",
      // Vitest suites only (node:test files stay on `node --test` / orphan-guard).
      "src/services/collector-client.test.ts",
      "src/services/mcp-setup.test.ts",
      "src/services/service-mode-bootstrap.test.ts",
      "src/utils/asset-src.test.ts",
      "src/utils/youtube-thumbnail.test.ts",
    ],
    setupFiles: ["src/test/setup-rtl.ts"],
    css: false,
  },
});
