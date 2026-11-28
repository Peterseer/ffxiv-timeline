/// <reference types="vite/client" />

interface Window {
  timelineDesktop?: {
    legacyDrafts: () => Promise<{ draft?: unknown; library?: unknown }[]>;
    savePng: (filename: string, bytes: ArrayBuffer) => Promise<string | null>;
    revealPng: (filePath: string) => Promise<void>;
  };
}
