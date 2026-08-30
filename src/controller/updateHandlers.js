const { app } = require("electron");
const {
  setupUpdater,
  checkForUpdates,
  downloadUpdate,
  quitAndInstall,
  isPortableBuild,
} = require("../core/updater");

class UpdateHandlers {
  constructor(mainWindow) {
    this.mainWindow = mainWindow;
  }

  register(ipcMain) {
    setupUpdater((status) => {
      if (this.mainWindow && !this.mainWindow.isDestroyed()) {
        this.mainWindow.webContents.send("update:status", status);
      }
    });

    ipcMain.handle("update:check", async () => {
      try {
        await checkForUpdates();
        return { ok: true };
      } catch (e) {
        return {
          ok: false,
          error: e?.message || "Unable to check for updates.",
        };
      }
    });

    ipcMain.handle("update:download", async () => {
      try {
        await downloadUpdate();
        return { ok: true };
      } catch (e) {
        return {
          ok: false,
          error: e?.message || "Unable to download the update.",
        };
      }
    });

    ipcMain.handle("update:install", () => quitAndInstall());
    ipcMain.handle("update:isPortable", () => isPortableBuild());
    ipcMain.handle("update:getVersion", () => app.getVersion());
  }
}

module.exports = { UpdateHandlers };
