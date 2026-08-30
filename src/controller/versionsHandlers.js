const { loadConfig, saveConfig } = require("../core/config");
const { getFeaturedVersions } = require("../core/versions");

class VersionsHandlers {
  register(ipcMain) {
    // Danh sách tin tức/tính năng nổi bật theo version, dùng cho trang chủ.
    // Gộp danh sách nổi bật hard-code sẵn với các phiên bản người dùng đã tự
    // thêm (lưu bền trong config.customVersions — xem ghi chú lỗi cũ ở
    // src/core/versions.js).
    ipcMain.handle("versions:list", () => {
      const config = loadConfig();
      return [...getFeaturedVersions(), ...(config.customVersions || [])];
    });

    ipcMain.handle("versions:add", (_event, version) => {
      const config = loadConfig();
      config.customVersions = config.customVersions || [];
      const alreadyKnown =
        getFeaturedVersions().some((v) => v.id === version.id) ||
        config.customVersions.some((v) => v.id === version.id);
      if (!alreadyKnown) {
        config.customVersions.push(version);
        saveConfig(config);
      }
      return true;
    });
  }
}

module.exports = { VersionsHandlers };
