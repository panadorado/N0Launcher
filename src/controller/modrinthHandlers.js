const { BrowserWindow, session } = require("electron");
const path = require("path");
const fs = require("fs");
const { findProfile, getProfileGameDir } = require("../core/profiles");
const { loadConfig, saveConfig } = require("../core/config");
const { installMrpack } = require("../core/modpackInstaller");
const { applyModrinthCustomizations } = require("../utils/modrinthCustom");

const openDevTool = false;

const FILE_TYPE_ROUTES = {
  ".jar": {
    type: "mod",
    resolver: (ctx) => path.join(ctx.gameDir, "mods"),
  },
  ".zip": {
    type: "resourcepack",
    resolver: (ctx) => path.join(ctx.gameDir, "resourcepacks"),
  },
  ".mrpack": {
    type: "modpack",
    resolver: (ctx) => path.join(ctx.rootDir, "modpacks"),
  },
};

class ModrinthHandlers {
  constructor(mainWindow) {
    this.mainWindow = mainWindow;
    this.modWin = null;
    this.currentContext = null;
  }

  register(ipcMain) {
    ipcMain.handle("mod:modrinth:openBrowser", this.openBrowser.bind(this));
    ipcMain.handle(
      "mod:modrinth:setActiveProfile",
      this.setActiveProfile.bind(this),
    );
  }

  async resolveContext(profileId) {
    const config = await loadConfig();
    const profile = findProfile(config, profileId);
    if (!profile) throw new Error(`Not found profile: ${profileId}`);
    const gameDir = getProfileGameDir(config, profile);
    const rootDir = path.resolve(config.root);
    return { profileId, gameDir, rootDir };
  }

  async setActiveProfile(_e, { profileId }) {
    this.currentContext = await this.resolveContext(profileId);
    return { ok: true };
  }

  async processMrpackFile(destPath) {
    const win = this.mainWindow;
    const sendToMain = (channel, payload) => {
      if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
    };

    try {
      const config = await loadConfig();
      const result = await installMrpack({
        mrpackPath: destPath,
        config,
        onProgress: (stage) => sendToMain("mod:modpack-progress", stage),
      });
      await saveConfig(config);

      sendToMain("mod:modpack-installed", {
        profileId: result.profileId,
        profileName: result.profileName,
        failedFiles: result.failedFiles,
      });
    } catch (e) {
      console.error("[processMrpackFile]", e);
      sendToMain("mod:modpack-failed", { message: e.message });
    }
  }

  async openBrowser(_e, { slugName, profileId, mcVersion, loader }) {
    this.currentContext = await this.resolveContext(profileId);

    if (this.modWin && !this.modWin.isDestroyed()) {
      this.modWin.focus();
      return { opened: true, reused: true };
    }

    const w = 666,
      h = 750;
    const modWin = new BrowserWindow({
      width: w,
      height: h,
      minWidth: w,
      minHeight: h,
      title: "Modrinth",
      backgroundColor: "#0b171a",
      parent: this.mainWindow || undefined,
      autoHideMenuBar: !openDevTool,
      resizable: openDevTool,
      webPreferences: {
        devTools: openDevTool,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        session: session.fromPartition("persist:modrinth-browser"),
      },
      icon: path.join(__dirname, "../assets/modrinth.png"),
    });

    if (openDevTool) modWin.webContents.openDevTools();
    this.modWin = modWin;

    modWin.on("closed", () => {
      if (this.modWin === modWin) this.modWin = null;
    });

    modWin.webContents.on("will-navigate", (event, url) => {
      if (!new URL(url).hostname.endsWith("modrinth.com"))
        event.preventDefault();
    });

    modWin.webContents.setWindowOpenHandler(({ url }) => {
      if (new URL(url).hostname.endsWith("modrinth.com"))
        return { action: "allow" };
      return { action: "deny" };
    });

    modWin.on("app-command", (e, cmd) => {
      if (cmd === "browser-backward" && modWin.webContents.canGoBack()) {
        modWin.webContents.goBack();
      } else if (
        cmd === "browser-forward" &&
        modWin.webContents.canGoForward()
      ) {
        modWin.webContents.goForward();
      }
    });

    applyModrinthCustomizations(modWin);

    modWin.webContents.session.on("will-download", (event, item) => {
      this.handleDownload(item);
    });

    const searchUrl =
      `https://modrinth.com/${!slugName ? "mods" : slugName}?q=${encodeURIComponent("")}` +
      (mcVersion ? `&v=${encodeURIComponent(mcVersion)}` : "") +
      (loader ? `&g=categories:${encodeURIComponent(loader)}` : "");
    modWin.loadURL(searchUrl);

    return { opened: true };
  }

  handleDownload(item) {
    const filename = item.getFilename();
    const ext = path.extname(filename).toLowerCase();
    const route = FILE_TYPE_ROUTES[ext];
    const ctx = this.currentContext;

    if (!route || !ctx) {
      item.cancel();
      return;
    }

    const targetDir = route.resolver(ctx);
    try {
      fs.mkdirSync(targetDir, { recursive: true });
    } catch (e) {
      console.error("[ModrinthHandlers] mkdir thất bại:", e);
      item.cancel();
      return;
    }

    let destPath = path.join(targetDir, filename);
    let i = 1;
    while (fs.existsSync(destPath)) {
      const fileExt = path.extname(filename);
      const base = path.basename(filename, fileExt);
      destPath = path.join(targetDir, `${base} (${i})${fileExt}`);
      i++;
    }
    item.setSavePath(destPath);

    let finished = false;

    const sendToMain = (channel, payload) => {
      const win = this.mainWindow;
      if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
    };

    item.on("updated", (_evt, state) => {
      if (finished || state !== "progressing" || item.isPaused()) return;
      const total = item.getTotalBytes();
      const received = item.getReceivedBytes();
      const percent = total > 0 ? Math.round((received / total) * 100) : -1;
      sendToMain("mod:download-progress", {
        filename: path.basename(destPath),
        type: route.type,
        percent,
        receivedBytes: received,
        totalBytes: total,
      });
    });

    item.once("done", (_evt, state) => {
      finished = true; // chặn mọi 'updated' đến sau đây

      if (state === "completed") {
        sendToMain("mod:installed", {
          filename: path.basename(destPath),
          path: destPath,
          type: route.type,
        });
        if (route.type === "modpack") {
          this.processMrpackFile(destPath);
        }
      } else {
        sendToMain("mod:install-failed", {
          filename: path.basename(destPath),
          type: route.type,
          state,
        });
      }
    });
  }
}

module.exports = { ModrinthHandlers };
