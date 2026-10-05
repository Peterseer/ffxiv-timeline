const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("timelineDesktop", {
  savePng: (filename, bytes) => ipcRenderer.invoke("timeline:save-png", filename, bytes),
  revealPng: (filePath) => ipcRenderer.invoke("timeline:reveal-png", filePath),
});
