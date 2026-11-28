const { app, BrowserWindow, shell, dialog, ipcMain, protocol } = require("electron");
const { spawn } = require("child_process");
const fs = require("fs");
const path = require("path");

const APP_URL = "ff14://timeline/";
protocol.registerSchemesAsPrivileged([{
  scheme: "ff14",
  privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true },
}]);

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".webp": "image/webp",
  ".woff2": "font/woff2",
};

function distRoot() {
  return path.join(__dirname, "..", "dist");
}

function isInside(root, file) {
  const relative = path.relative(root, file);
  return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative));
}

function serve(root) {
  protocol.handle("ff14", async (request) => {
    if (!request.url.startsWith(APP_URL)) return new Response(null, { status: 403 });
    try {
      const pathname = decodeURIComponent(new URL(request.url).pathname);
      const file = path.join(root, pathname.endsWith("/") ? pathname + "index.html" : pathname);
      if (!isInside(root, file)) return new Response(null, { status: 403 });
      const bytes = await fs.promises.readFile(file);
      return new Response(bytes, { headers: { "Content-Type": MIME[path.extname(file)] || "application/octet-stream" } });
    } catch {
      return new Response(null, { status: 404 });
    }
  });
}

function createWindow() {
  const win = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 1100,
    minHeight: 720,
    title: "FF14 Timeline",
    backgroundColor: "#101218",
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  win.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: "deny" };
  });

  win.webContents.on("will-navigate", (event, url) => {
    const local = url.startsWith(APP_URL);
    if (!local) {
      event.preventDefault();
      shell.openExternal(url);
    }
  });

  if (process.env.FF14_TIMELINE_EXPORT_SMOKE === "1") {
    win.webContents.once("did-finish-load", async () => {
      try {
        setTimeout(() => app.exit(1), 30000);
        const filename = "中文重命名测试.png";
        const directory = pngDirectory();
        const file = path.join(directory, filename);
        await fs.promises.mkdir(directory, { recursive: true });
        await fs.promises.unlink(file).catch(() => {});
        await win.webContents.executeJavaScript(`(async () => {
          while (!document.querySelector(".stage-tools .primary")) await new Promise(requestAnimationFrame);
          await Promise.all([...document.images].map(image => image.decode().catch(() => {})));
          document.querySelector(".stage-tools .primary").click();
        })()`);
        let tries = 0;
        const timer = setInterval(() => {
          if (fs.existsSync(file) && fs.statSync(file).size > 1000) { clearInterval(timer); app.exit(0); }
          else if (++tries > 300) { clearInterval(timer); app.exit(1); }
        }, 100);
      } catch (error) {
        console.error("Export smoke failed", error);
        app.exit(1);
      }
    });
  }
  if (process.env.FF14_TIMELINE_SMOKE === "1") {
    win.webContents.once("did-finish-load", () => {
      setTimeout(async () => {
        const report = await win.webContents.executeJavaScript(`(() => {
          const images = [...document.images];
          return {
            title: document.title,
            text: document.body.innerText.includes("时间轴"),
            images: images.length,
            loaded: images.filter((img) => img.complete && img.naturalWidth > 0).length,
          };
        })()`);
        const file = path.join(app.getPath("temp"), "ff14-timeline-smoke.json");
        fs.writeFileSync(file, JSON.stringify(report));
        app.exit(report.text && report.loaded > 0 ? 0 : 1);
      }, 600);
    });
  }

  win.loadURL(APP_URL);
  return win;
}

function pngDirectory() {
  return process.env.FF14_TIMELINE_EXPORT_SMOKE === "1"
    ? path.join(app.getPath("temp"), "ff14-timeline-export-smoke")
    : app.getPath("pictures");
}

async function choosePngPath(win, filename) {
  const directory = pngDirectory();
  if (process.env.FF14_TIMELINE_EXPORT_SMOKE === "1") return path.join(directory, "中文重命名测试.png");
  if (process.platform !== "win32") {
    const result = await dialog.showSaveDialog(win, {
      title: "保存时间轴图片", defaultPath: path.join(directory, filename), filters: [{ name: "PNG 图片", extensions: ["png"] }],
    });
    return result.canceled ? null : result.filePath;
  }
  const handle = win.getNativeWindowHandle();
  const owner = (handle.length === 8 ? handle.readBigUInt64LE() : handle.readUInt32LE()).toString();
  const script = await fs.promises.readFile(path.join(__dirname, "windows-save.ps1"), "utf8");
  const powershell = path.join(process.env.SystemRoot, "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
  return new Promise((resolve, reject) => {
    const child = spawn(powershell, ["-NoLogo", "-NoProfile", "-NonInteractive", "-STA", "-Command", script], {
      windowsHide: true, stdio: ["ignore", "pipe", "pipe"],
      env: { ...process.env, FF14_PNG_SAVE_REQUEST: JSON.stringify({ owner, directory, filename }) },
    });
    const closePicker = () => child.kill();
    win.once("closed", closePicker);
    let output = "", diagnostic = "";
    child.stdout.setEncoding("utf8").on("data", chunk => { output += chunk; });
    child.stderr.setEncoding("utf8").on("data", chunk => { diagnostic += chunk; });
    child.once("error", reject);
    child.once("close", code => {
      win.removeListener("closed", closePicker);
      if (code === 0) resolve(output || null);
      else reject(new Error("SAVE_DIALOG_FAILED " + diagnostic.trim()));
    });
  });
}

const savedPngPaths = new Set();
const pendingPngPaths = new WeakMap();

ipcMain.handle("timeline:legacy-drafts", async event => {
  if (event.senderFrame !== event.sender.mainFrame || !event.senderFrame.url.startsWith(APP_URL)) return [];
  const { legacyTimelines } = require("./legacy-timelines.cjs");
  return legacyTimelines(app.getPath("sessionData"), app.getPath("temp"));
});

ipcMain.handle("timeline:choose-png", async (event, filename) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (!win || event.senderFrame !== event.sender.mainFrame || !event.senderFrame.url.startsWith(APP_URL)) throw new Error("Invalid PNG request");
  pendingPngPaths.delete(event.sender);
  const base = path.win32.basename(String(filename))
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_")
    .replace(/\.png$/i, "")
    .replace(/[. ]+$/g, "")
    .trim()
    .slice(0, 120) || "时间轴";
  const filePath = await choosePngPath(win, base + ".png");
  if (filePath) pendingPngPaths.set(event.sender, filePath);
  return filePath;
});

ipcMain.handle("timeline:save-png", async (event, filePath, bytes) => {
  if (!filePath || pendingPngPaths.get(event.sender) !== filePath || !(bytes instanceof ArrayBuffer)) throw new Error("Invalid PNG request");
  pendingPngPaths.delete(event.sender);
  await fs.promises.writeFile(filePath, Buffer.from(bytes));
  savedPngPaths.add(path.resolve(filePath));
});

ipcMain.handle("timeline:reveal-png", async (_event, filePath) => {
  const absolute = path.resolve(String(filePath));
  if (!savedPngPaths.has(absolute)) throw new Error("Invalid PNG path");
  shell.showItemInFolder(absolute);
});
if (process.env.FF14_TIMELINE_EXPORT_SMOKE === "1") {
  app.setPath("userData", path.join(app.getPath("temp"), "ff14-timeline-export-smoke-profile"));
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on("second-instance", () => {
    const [win] = BrowserWindow.getAllWindows();
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.focus();
  });

  app.whenReady().then(async () => {
    const root = distRoot();
    if (!fs.existsSync(path.join(root, "index.html"))) {
      app.exit(1);
      return;
    }
    serve(root);
    createWindow();
  });

  app.on("window-all-closed", () => {
    app.quit();
  });
}
