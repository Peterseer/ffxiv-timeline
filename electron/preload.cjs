const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("timelineDesktop", {
  legacyDrafts: () => ipcRenderer.invoke("timeline:legacy-drafts"),
  savePng: (filename, bytes) => ipcRenderer.invoke("timeline:save-png", filename, bytes),
  revealPng: (filePath) => ipcRenderer.invoke("timeline:reveal-png", filePath),
});
