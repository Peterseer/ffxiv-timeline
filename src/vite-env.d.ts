/// <reference types="vite/client" />

interface Window {
  timelineDesktop?: {
    legacyDrafts: () => Promise<{ draft?: unknown; library?: unknown }[]>;
    choosePng: (filename: string) => Promise<string | null>;
    savePng: (filePath: string, bytes: ArrayBuffer) => Promise<void>;
    revealPng: (filePath: string) => Promise<void>;
  };
}
