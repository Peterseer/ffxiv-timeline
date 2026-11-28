const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("timelineDesktop", {
  legacyDrafts: () => ipcRenderer.invoke("timeline:legacy-drafts"),
  choosePng: filename => ipcRenderer.invoke("timeline:choose-png", filename),
  savePng: (filePath, bytes) => ipcRenderer.invoke("timeline:save-png", filePath, bytes),
  revealPng: (filePath) => ipcRenderer.invoke("timeline:reveal-png", filePath),
});
