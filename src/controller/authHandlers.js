const { shell } = require("electron");
const {
  loginWithMicrosoftAccount,
  loginWithMicrosoftAuthentication,
  logoutMicrosoft,
  loginOffline,
  loginWithElyBy,
  logoutElyby,
  refreshAccount,
} = require("../core/auth");

class AuthHandlers {
  constructor(mainWindow) {
    this.mainWindow = mainWindow;
  }

  register(ipcMain) {
    ipcMain.handle("auth:loginWithMicrosoftAccount", () =>
      loginWithMicrosoftAccount(),
    );

    // Đăng nhập Microsoft bằng device code: đẩy mã (userCode/verificationUri)
    // sang renderer ngay khi có, qua cùng kênh sự kiện giống launcher:progress,
    // vì ipcMain.handle chỉ trả về được 1 lần lúc xong, không stream giữa chừng.
    ipcMain.handle("auth:loginWithMicrosoftAuthentication", () =>
      loginWithMicrosoftAuthentication((deviceCode) => {
        if (this.mainWindow && !this.mainWindow.isDestroyed()) {
          this.mainWindow.webContents.send("auth:deviceCode", deviceCode);
        }
      }),
    );

    ipcMain.handle("auth:logoutMicrosoft", (_event, uuid, provider) =>
      logoutMicrosoft(uuid, provider),
    );

    // Mở URL đăng nhập Microsoft (device code) trên trình duyệt hệ thống.
    // Phải làm ở main process: preload chạy sandbox không có module `shell`.
    // Vẫn giữ kiểm tra domain microsoft.com để tránh mở URL bất kỳ.
    ipcMain.handle("auth:openMicrosoftLoginPage", (_event, url) => {
      const parsed = new URL(url);
      const isMicrosoft =
        parsed.protocol === "https:" &&
        /(^|\.)microsoft\.com$/.test(parsed.hostname);
      if (!isMicrosoft) throw new Error("Invalid URL.");
      return shell.openExternal(parsed.href);
    });

    ipcMain.handle("auth:loginOffline", (_event, username) =>
      loginOffline(username),
    );

    ipcMain.handle("auth:loginWithElyBy", (_event, login, password) =>
      loginWithElyBy(login, password),
    );

    ipcMain.handle("auth:logoutElyby", (_event, uuid) => logoutElyby(uuid));

    // Kiểm tra + làm mới token trước khi launch — renderer gọi ngay trước
    // launchGame() thay vì để launcher.js âm thầm dùng token đã hết hạn.
    ipcMain.handle("auth:refreshAccount", (_event, account) =>
      refreshAccount(account),
    );
  }
}

module.exports = { AuthHandlers };
