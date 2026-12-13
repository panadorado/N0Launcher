const { BrowserWindow } = require("electron");

// Nút thu nhỏ / phóng to / đóng của thanh tiêu đề tự vẽ.
class WindowHandlers {
  constructor(mainWindow) {
    this.mainWindow = mainWindow;
  }

  register(ipcMain) {
    const from = (event) => BrowserWindow.fromWebContents(event.sender);

    ipcMain.handle("window:minimize", (e) => from(e)?.minimize());
    ipcMain.handle("window:toggleMaximize", (e) => {
      const win = from(e);
      if (!win) return;
      if (win.isMaximized()) win.unmaximize();
      else win.maximize();
    });
    ipcMain.handle("window:close", (e) => from(e)?.close());
    ipcMain.handle("window:isMaximized", (e) => !!from(e)?.isMaximized());

    const win = this.mainWindow;
    const notify = () => {
      if (!win.isDestroyed())
        win.webContents.send("window:maximized", win.isMaximized());
    };
    win?.on("maximize", notify);
    win?.on("unmaximize", notify);
  }
}

module.exports = { WindowHandlers };
