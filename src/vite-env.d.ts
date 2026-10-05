/// <reference types="vite/client" />

interface Window {
  timelineDesktop?: {
    savePng: (filename: string, bytes: ArrayBuffer) => Promise<string | null>;
    revealPng: (filePath: string) => Promise<void>;
  };
}
