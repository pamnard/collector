import path from "node:path";
import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import packageJson from "./package.json";

const rootDir = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig(() => {
  // @ts-expect-error process is a nodejs global
  const host = process.env.VITE_DEV_HOST;

  return {
    plugins: [tailwindcss(), react()],
    resolve: {
      // Match TypeScript customConditions — typecheck/dev resolve package source, not stale dist.
      conditions: ["@collector/source"],
      alias: {
        "@": path.resolve(rootDir, "./src"),
      },
    },
    define: {
      __APP_VERSION__: JSON.stringify(packageJson.version),
    },
    clearScreen: false,
    server: {
      port: 1420,
      strictPort: true,
      host: host || false,
      hmr: host
        ? {
            protocol: "ws",
            host,
            port: 24678,
          }
        : undefined,
      watch: {
        ignored: ["**/packages/**/dist/**"],
      },
    },
  };
});
