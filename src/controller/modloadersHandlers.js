const {
  getLoaderVersionsFor,
  getVanillaVersions,
} = require("../core/modloaders");

class ModloadersHandlers {
  register(ipcMain) {
    ipcMain.handle("modloaders:getGameVersions", () => getVanillaVersions());
    ipcMain.handle(
      "modloaders:getLoaderVersions",
      (_event, loader, mcVersion) => getLoaderVersionsFor(loader, mcVersion),
    );
  }
}

module.exports = { ModloadersHandlers };
