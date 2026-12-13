const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("api", {
  // ---- Thanh tiêu đề tự vẽ ----
  window: {
    platform: process.platform,
    minimize: () => ipcRenderer.invoke("window:minimize"),
    toggleMaximize: () => ipcRenderer.invoke("window:toggleMaximize"),
    close: () => ipcRenderer.invoke("window:close"),
    isMaximized: () => ipcRenderer.invoke("window:isMaximized"),
    onMaximizedChange: (callback) =>
      ipcRenderer.on("window:maximized", (_e, value) => callback(value)),
  },
  loginWithMicrosoftAccount: () =>
    ipcRenderer.invoke("auth:loginWithMicrosoftAccount"),
  loginWithMicrosoftAuthentication: () =>
    ipcRenderer.invoke("auth:loginWithMicrosoftAuthentication"),
  logoutMicrosoft: (uuid, provider) =>
    ipcRenderer.invoke("auth:logoutMicrosoft", uuid, provider),
  // Đăng ký lắng nghe mã đăng nhập Microsoft (device code) gửi từ main
  // process ngay khi có, trước khi loginWithMicrosoftAuthentication() resolve xong.
  onMicrosoftDeviceCode: (callback) => {
    const listener = (_event, data) => callback(data);
    ipcRenderer.on("auth:deviceCode", listener);
    return () => ipcRenderer.removeListener("auth:deviceCode", listener);
  },
  // Mở URL đăng nhập Microsoft trên trình duyệt hệ thống — thực hiện ở main
  // process (qua IPC) vì preload chạy sandbox không có sẵn module `shell`
  // (gọi shell.openExternal thẳng ở đây sẽ ném "Cannot read properties of
  // undefined (reading 'openExternal')"). Việc kiểm tra URL có đúng domain
  // microsoft.com hay không cũng được main process tự làm lại cho chắc.
  openMicrosoftLoginPage: (url) =>
    ipcRenderer.invoke("auth:openMicrosoftLoginPage", url),
  loginOffline: (username) => ipcRenderer.invoke("auth:loginOffline", username),
  loginWithElyBy: (login, password) =>
    ipcRenderer.invoke("auth:loginWithElyBy", login, password),
  logoutElyby: (uuid) => ipcRenderer.invoke("auth:logoutElyby", uuid),

  launchGame: (account, profileId) =>
    ipcRenderer.invoke("launcher:launchGame", account, profileId),
  refreshAccount: (account) =>
    ipcRenderer.invoke("auth:refreshAccount", account),
  cancelInstall: () => ipcRenderer.invoke("launcher:cancelInstall"),
  loadConfig: () => ipcRenderer.invoke("config:load"),
  saveConfig: (config) => ipcRenderer.invoke("config:save", config),

  getVersionList: () => ipcRenderer.invoke("versions:list"),
  addVersion: (version) => ipcRenderer.invoke("versions:add", version),

  selectFolder: () => ipcRenderer.invoke("dialog:selectFolder"),

  // ---- Kiểm tra Java ----
  checkJava: (profileId) => ipcRenderer.invoke("system:checkJava", profileId),

  // ---- RAM vật lý của máy (để set max thanh trượt RAM trong Cài đặt) ----
  recommendRam: (profileId) =>
    ipcRenderer.invoke("system:recommendRam", profileId),
  getVersionNews: (profileId, tab, force) =>
    ipcRenderer.invoke("news:get", profileId, tab, force),
  openNewsLink: (url) => ipcRenderer.invoke("news:open", url),
  getMemoryInfo: () => ipcRenderer.invoke("system:getMemoryInfo"),

  // ---- Xem / đổi skin nhân vật ----
  getSkinInfo: (account) => ipcRenderer.invoke("skin:get", account),
  selectAndUploadSkin: (account, variant) =>
    ipcRenderer.invoke("skin:selectAndUpload", account, variant),
  getCachedSkinInfo: (uuid) => ipcRenderer.invoke("skin:getCached", uuid),

  // ---- Mạng & Mirror tải xuống ----
  checkMirrors: () => ipcRenderer.invoke("network:checkMirrors"),

  // ---- Mods & Resource Packs ----
  listMods: (profileId) => ipcRenderer.invoke("mods:list", profileId),
  setModEnabled: (profileId, file, enabled) =>
    ipcRenderer.invoke("mods:setEnabled", profileId, file, enabled),
  deleteMod: (profileId, file) =>
    ipcRenderer.invoke("mods:delete", profileId, file),
  listResourcePacks: (profileId) =>
    ipcRenderer.invoke("resourcepacks:list", profileId),
  openModsFolder: (profileId) =>
    ipcRenderer.invoke("mods:openFolder", profileId),
  openResourcePacksFolder: (profileId) =>
    ipcRenderer.invoke("resourcepacks:openFolder", profileId),

  // ---- Cấu hình (Profiles) ----
  listProfiles: () => ipcRenderer.invoke("profiles:list"),
  createProfile: (profileInput) =>
    ipcRenderer.invoke("profiles:create", profileInput),
  deleteProfile: (profileId) =>
    ipcRenderer.invoke("profiles:delete", profileId),
  openProfileFolder: (profileId) =>
    ipcRenderer.invoke("profiles:openFolder", profileId),

  // ---- Danh sách phiên bản theo loader ----
  getGameVersions: () => ipcRenderer.invoke("modloaders:getGameVersions"),
  getLoaderVersions: (loader, mcVersion) =>
    ipcRenderer.invoke("modloaders:getLoaderVersions", loader, mcVersion),

  // Đăng ký lắng nghe tiến trình tải/giải nén/khởi chạy game.
  // Trả về hàm huỷ đăng ký để tránh rò rỉ listener nếu cần gọi lại.
  onLauncherProgress: (callback) => {
    const listener = (_event, data) => callback(data);
    ipcRenderer.on("launcher:progress", listener);
    return () => ipcRenderer.removeListener("launcher:progress", listener);
  },

  // ---- Kiểm tra & tải bản cập nhật ----
  checkForUpdates: () => ipcRenderer.invoke("update:check"),
  downloadUpdate: () => ipcRenderer.invoke("update:download"),
  installUpdate: () => ipcRenderer.invoke("update:install"),
  isPortableBuild: () => ipcRenderer.invoke("update:isPortable"),
  getAppVersion: () => ipcRenderer.invoke("update:getVersion"),
  onUpdateStatus: (callback) => {
    const listener = (_event, data) => callback(data);
    ipcRenderer.on("update:status", listener);
    return () => ipcRenderer.removeListener("update:status", listener);
  },

  //
  modrinth: {
    openBrowser: (params) =>
      ipcRenderer.invoke("mod:modrinth:openBrowser", params),
    setActiveProfile: (params) =>
      ipcRenderer.invoke("mod:modrinth:setActiveProfile", params),
    onInstalled: (cb) =>
      ipcRenderer.on("mod:installed", (_e, data) => cb(data)),
    onInstallFailed: (cb) =>
      ipcRenderer.on("mod:install-failed", (_e, data) => cb(data)),
    onInstallNote: (cb) =>
      ipcRenderer.on("mod:install-note", (_e, data) => cb(data)),
    onDownloadProgress: (cb) =>
      ipcRenderer.on("mod:download-progress", (_e, data) => cb(data)),
    onModpackProgress: (cb) =>
      ipcRenderer.on("mod:modpack-progress", (_e, data) => cb(data)),
    onModpackInstalled: (cb) =>
      ipcRenderer.on("mod:modpack-installed", (_e, data) => cb(data)),
    onModpackFailed: (cb) =>
      ipcRenderer.on("mod:modpack-failed", (_e, data) => cb(data)),
  },
});
