const { loadConfig } = require("../core/config");
const { launchGame } = require("../core/launcher");
const { cancelInstall } = require("../core/installClient");
const { throttleProgress } = require("../utils/throttleProgress");

class LauncherHandlers {
  constructor(mainWindow) {
    this.mainWindow = mainWindow;
  }

  // Áp dụng hành động cửa sổ sau khi game đã khởi chạy xong (thu nhỏ/đóng
  // launcher/không làm gì) theo cấu hình config.launch của người dùng.
  applyPostLaunchWindowAction() {
    if (!this.mainWindow || this.mainWindow.isDestroyed()) return;
    const config = loadConfig();
    switch (config.launch) {
      case "minimizeOption": {
        this.mainWindow.minimize();
        break;
      }
      case "closeOption": {
        this.mainWindow.close();
        break;
      }
      case "noneOption":
      default: {
        break;
      }
    }
  }

  register(ipcMain) {
    ipcMain.handle(
      "launcher:launchGame",
      async (_event, account, profileId) => {
        try {
          const send = throttleProgress((progress) => {
            if (this.mainWindow && !this.mainWindow.isDestroyed()) {
              this.mainWindow.webContents.send("launcher:progress", progress);
            }
          });
          return await launchGame(account, profileId, (progress) => {
            send(progress);
            if (progress.phase === "launched") {
              this.applyPostLaunchWindowAction();
            }
          });
        } catch (e) {
          console.error("[launchGame] Error launching the game:", e);

          if (
            e &&
            e.name === "AggregateError" &&
            Array.isArray(e.errors) &&
            e.errors.length
          ) {
            // Gộp thông điệp của từng lỗi con (thường là lỗi tải file:
            // ENOTFOUND, ECONNRESET, timeout...) thành 1 chuỗi dễ đọc.
            const details = e.errors
              .map((sub) => sub?.message || String(sub))
              .join("; ");
            throw new Error(
              `Unable to launch the game due to a network error while downloading necessary files (${e.errors.length} errors): ${details}. 
              Please check your Internet connection, temporarily disable any VPN or proxy, or check if your firewall or antivirus is blocking the launcher.`,
            );
          }

          throw new Error(
            `${e?.message || "Unable to launch the game. Check the latest ERROR log for details."}`,
          );
        }
      },
    );

    // Nút "Dừng tải" ở trang chủ: huỷ tác vụ tải (Forge/NeoForge/Fabric/
    // vanilla/thư viện phụ thuộc) đang chạy, nếu có.
    ipcMain.handle("launcher:cancelInstall", () => cancelInstall());
  }
}

module.exports = { LauncherHandlers };
