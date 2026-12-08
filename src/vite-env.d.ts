/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_DEV_MOCK?: string;
  readonly VITEST?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}

declare const __APP_VERSION__: string;
