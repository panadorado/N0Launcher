const os = require("os");
const { dialog } = require("electron");
const { loadConfig } = require("../core/config");
const { findProfile, getProfileGameDir } = require("../core/profiles");
const { planRam, listEnabledMods } = require("../core/ram");
const {
  getInstalledJavaMajorVersion,
  estimateRequiredJavaMajor,
} = require("../core/launcher");
const { checkMirrorHealth } = require("../core/network");
const {
  isInsideInstallDir,
  warnUnsafeGameDir,
} = require("../core/gameDirGuard");

class SystemHandlers {
  constructor(mainWindow) {
    this.mainWindow = mainWindow;
  }

  register(ipcMain) {
    // RAM đề xuất cho 1 cấu hình, cùng cách tính với lúc khởi chạy.
    ipcMain.handle("system:recommendRam", (_event, profileId) => {
      const config = loadConfig();
      const profile = findProfile(config, profileId);
      if (!profile) return planRam(null);
      return planRam(profile, listEnabledMods(getProfileGameDir(config, profile)));
    });

    // Kiểm tra Java chủ động (không cần bấm "Chơi" mới biết). Nếu có
    // profileId, so sánh luôn với yêu cầu Java của phiên bản đó; nếu không,
    // chỉ trả về thông tin Java đã cài trên máy.
    ipcMain.handle("system:checkJava", async (_event, profileId) => {
      const config = loadConfig();
      const javaPath = config.javaPath || "java";
      const installedMajor = await getInstalledJavaMajorVersion(javaPath);

      let requiredMajor = null;
      let gameVersion = null;
      if (profileId) {
        const profile = findProfile(config, profileId);
        if (profile) {
          gameVersion = profile.gameVersion;
          requiredMajor = estimateRequiredJavaMajor(profile.gameVersion);
        }
      }

      return {
        javaPath,
        installed: installedMajor !== null,
        installedMajor,
        requiredMajor,
        gameVersion,
        compatible:
          installedMajor !== null &&
          (requiredMajor === null || installedMajor >= requiredMajor),
      };
    });

    // Trả tổng RAM vật lý của máy (MB) để renderer set max cho thanh trượt
    // RAM trong Cài đặt — trước đây bị hard-code max="16384" (16GB) trên UI,
    // khiến máy có nhiều hơn 16GB không thể cấp phát hết, còn máy ít hơn
    // 16GB thì thanh trượt cho chọn mức RAM ảo không tồn tại (kéo max sẽ
    // khiến Java -Xmx vượt quá RAM thật, gây OOM/crash khi launch).
    ipcMain.handle("system:getMemoryInfo", () => {
      const totalMB = Math.floor(os.totalmem() / (1024 * 1024));
      const freeMB = Math.floor(os.freemem() / (1024 * 1024));
      return { totalMB, freeMB };
    });

    // Kiểm tra mirror ở Settings — ping thử các nguồn tải chính + mirror
    // dự phòng, trả về danh sách kèm trạng thái/độ trễ.
    ipcMain.handle("network:checkMirrors", () => checkMirrorHealth());

    // Mở dialog chọn thư mục hệ điều hành cho "Đường dẫn game". Trả về
    // null nếu người dùng bấm Huỷ, để renderer biết không thay đổi gì.
    ipcMain.handle("dialog:selectFolder", async () => {
      const result = await dialog.showOpenDialog(this.mainWindow, {
        properties: ["openDirectory"],
        title: "Select the game installation folder.",
      });
      if (result.canceled || result.filePaths.length === 0) return null;
      const dir = result.filePaths[0];
      if (isInsideInstallDir(dir)) {
        await warnUnsafeGameDir(this.mainWindow, dir);
        return null; // không nhận thư mục này
      }
      return dir;
    });
  }
}

module.exports = { SystemHandlers };
