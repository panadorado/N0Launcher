const { shell } = require("electron");
const { loadConfig, saveConfig } = require("../core/config");
const {
  listProfiles,
  addProfile,
  removeProfile,
  findProfile,
  ensureProfileDir,
} = require("../core/profiles");

class ProfilesHandlers {
  register(ipcMain) {
    ipcMain.handle("profiles:list", () => {
      const config = loadConfig();
      return listProfiles(config);
    });

    ipcMain.handle("profiles:create", (_event, profileInput) => {
      const config = loadConfig();
      const profile = addProfile(config, profileInput);
      // Tạo sẵn thư mục riêng (nếu là mod loader) để tránh xung đột mod
      // ngay từ lúc tạo cấu hình, không cần đợi tới lúc bấm Chơi.
      ensureProfileDir(config, profile);
      saveConfig(config);
      return profile;
    });

    ipcMain.handle("profiles:delete", async (_event, profileId) => {
      try {
        const config = loadConfig();
        await removeProfile(config, profileId);
        saveConfig(config);
        return { success: true };
      } catch (e) {
        console.error("[profiles:delete] Error deleting profile:", e);
        return {
          success: false,
          message: e.message || "Unable to delete the profile.",
        };
      }
    });

    ipcMain.handle("profiles:openFolder", async (_event, profileId) => {
      const config = loadConfig();
      const profile = findProfile(config, profileId);
      const dir = ensureProfileDir(config, profile || { loader: "vanilla" });
      await shell.openPath(dir);
      return true;
    });
  }
}

module.exports = { ProfilesHandlers };
