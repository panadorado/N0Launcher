const { getSkinInfo, selectAndUploadSkin } = require("../core/skin");

class SkinHandlers {
  register(ipcMain) {
    ipcMain.handle("skin:get", (_event, account) => getSkinInfo(account));
    ipcMain.handle("skin:selectAndUpload", (_event, account, variant) =>
      selectAndUploadSkin(account, variant),
    );
  }
}

module.exports = { SkinHandlers };
