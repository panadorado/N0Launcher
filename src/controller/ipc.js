const { ipcMain } = require("electron");
const { AuthHandlers } = require("./authHandlers");
const { ConfigHandlers } = require("./configHandlers");
const { LauncherHandlers } = require("./launcherHandlers");
const { ModsHandlers } = require("./modsHandlers");
const { VersionsHandlers } = require("./versionsHandlers");
const { ProfilesHandlers } = require("./profilesHandlers");
const { ModloadersHandlers } = require("./modloadersHandlers");
const { SystemHandlers } = require("./systemHandlers");
const { UpdateHandlers } = require("./updateHandlers");
const { SkinHandlers } = require("./skinHandlers");
const { ModrinthHandlers } = require("./modrinthHandlers");
const { NewsHandlers } = require("./newsHandlers");
const { WindowHandlers } = require("./windowHandlers");

function registerIpcHandlers(mainWindow) {
  const handlerGroups = [
    new AuthHandlers(mainWindow),
    new ConfigHandlers(),
    new LauncherHandlers(mainWindow),
    new ModsHandlers(),
    new VersionsHandlers(),
    new ProfilesHandlers(),
    new ModloadersHandlers(),
    new SystemHandlers(mainWindow),
    new UpdateHandlers(mainWindow),
    new SkinHandlers(),
    new ModrinthHandlers(mainWindow),
    new NewsHandlers(),
    new WindowHandlers(mainWindow),
  ];

  for (const group of handlerGroups) {
    group.register(ipcMain);
  }
}

module.exports = { registerIpcHandlers };
