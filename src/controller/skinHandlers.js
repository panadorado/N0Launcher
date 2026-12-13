const {
  getSkinInfo,
  selectAndUploadSkin,
  getCachedSkinInfo,
} = require("../core/skin");

class SkinHandlers {
  register(ipcMain) {
    ipcMain.handle("skin:get", (_event, account) => getSkinInfo(account));
    ipcMain.handle("skin:selectAndUpload", (_event, account, variant) =>
      selectAndUploadSkin(account, variant),
    );
    // Đọc skin đã cache theo uuid, KHÔNG gọi API mạng — dùng để hiển thị
    // avatar thật cho các tài khoản không phải đang active (dropdown chuyển
    // tài khoản) mà không phải fetch lại mỗi lần render.
    ipcMain.handle("skin:getCached", (_event, uuid) => getCachedSkinInfo(uuid));
  }
}

module.exports = { SkinHandlers };
