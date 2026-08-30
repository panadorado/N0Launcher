const { loadConfig, saveConfig } = require("../core/config");

class ConfigHandlers {
  register(ipcMain) {
    ipcMain.handle("config:load", () => loadConfig());
    ipcMain.handle("config:save", (_event, config) => saveConfig(config));
  }
}

module.exports = { ConfigHandlers };
