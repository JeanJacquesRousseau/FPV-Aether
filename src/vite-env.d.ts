/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_DEV_CATALOG?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}

declare const __AETHER_BUILD_SHA__: string;
