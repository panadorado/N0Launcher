const path = require("path");
const { app, shell } = require("electron");
const { loadConfig } = require("../core/config");
const { findProfile } = require("../core/profiles");
const { getNetworkOptions } = require("../core/network");
const { createVersionNews, isAllowed } = require("../services/versionNews");
const { createFetchText } = require("../services/newsFetch");

class NewsHandlers {
  register(ipcMain) {
    const news = createVersionNews({
      fetchText: createFetchText(() => getNetworkOptions().dispatcher),
      cacheFile: path.join(app.getPath("userData"), "version-news-cache.json"),
    });

    // Phiên bản và loader lấy từ cấu hình đã lưu, không tin giá trị renderer gửi.
    ipcMain.handle("news:get", (_event, profileId, tab, force) => {
      const profile = findProfile(loadConfig(), profileId);
      if (!profile) return { data: null, error: "invalid" };
      return news.get({
        tab,
        gameVersion: profile.gameVersion,
        loaderVersion: tab === profile.loader ? profile.loaderVersion : null,
        force: !!force,
      });
    });

    ipcMain.handle("news:open", (_event, url) => {
      if (!isAllowed(url)) throw new Error("Invalid URL.");
      return shell.openExternal(new URL(url).href);
    });
  }
}

module.exports = { NewsHandlers };
