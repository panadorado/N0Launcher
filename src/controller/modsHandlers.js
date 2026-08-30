const path = require("path");
const fs = require("fs");
const { shell } = require("electron");
const { loadConfig } = require("../core/config");
const { findProfile, getProfileGameDir } = require("../core/profiles");
const {
  listMods,
  setModEnabled,
  deleteMod,
  listResourcePacks,
} = require("../core/mods");

class ModsHandlers {
  register(ipcMain) {
    ipcMain.handle("mods:list", (_event, profileId) => listMods(profileId));
    ipcMain.handle("mods:setEnabled", (_event, profileId, file, enabled) =>
      setModEnabled(profileId, file, enabled),
    );
    ipcMain.handle("mods:delete", (_event, profileId, file) =>
      deleteMod(profileId, file),
    );
    ipcMain.handle("resourcepacks:list", (_event, profileId) =>
      listResourcePacks(profileId),
    );

    // Mở thư mục mods/ ngoài Explorer/Finder — tiện cho ai muốn kéo-thả
    // file mod thủ công thay vì phải tự tìm đường dẫn.
    ipcMain.handle("mods:openFolder", (_event, profileId) => {
      const config = loadConfig();
      const profile = findProfile(config, profileId);
      if (!profile) throw new Error("This configuration was not found.");
      const dir = path.join(getProfileGameDir(config, profile), "mods");
      fs.mkdirSync(dir, { recursive: true });
      return shell.openPath(dir);
    });

    ipcMain.handle("resourcepacks:openFolder", (_event, profileId) => {
      const config = loadConfig();
      const profile = findProfile(config, profileId);
      if (!profile) throw new Error("This configuration was not found.");
      const dir = path.join(
        getProfileGameDir(config, profile),
        "resourcepacks",
      );
      fs.mkdirSync(dir, { recursive: true });
      return shell.openPath(dir);
    });
  }
}

module.exports = { ModsHandlers };
