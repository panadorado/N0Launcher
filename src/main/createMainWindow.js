const { screen, BrowserWindow, session } = require("electron");
const { registerIpcHandlers } = require("../controller/ipc");
const { loadConfig } = require("../core/config");
const { checkForUpdates } = require("../core/updater");
const path = require("path");

// ====================== KHỞI TẠO LOGGER ======================
const logger = require("../utils/logger");

// =============================================================
const CSP = require("../utils/contentSecurityPolicy");
const logWebContents = require("./logWebContents");

// ====================== Renderer Console ======================
function setupRendererLogging(win) {
  win.webContents.on("console-message", (event) => {
    const { level, message, lineNumber, sourceId } = event;
    const levels = { 0: "DEBUG", 1: "INFO", 2: "WARN", 3: "ERROR" };
    const logLevel = levels[level] || "INFO";
    logger(logLevel, `${message} (${sourceId}:${lineNumber})`);
  });
}

module.exports = function (app, openDevTool) {
  // Khi người dùng cố mở instance thứ 2
  app.on("second-instance", () => {
    // Focus cửa sổ chính nếu đã mở
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  let mainWindow;
  function createWindow() {
    mainWindow = new BrowserWindow({
      width: 1024,
      height: 768,
      minWidth: 1024,
      minHeight: 768,
      autoHideMenuBar: true,
      webPreferences: {
        devTools: openDevTool,
        preload: path.join(__dirname, "../preload/index.js"),
        nodeIntegration: false,
        contextIsolation: true,
      },
      icon: path.join(__dirname, "../assets/N0Launcher.png"),
    });

    const { webRequest } = session.defaultSession;
    webRequest.onHeadersReceived((details, callback) => CSP(details, callback));

    mainWindow.loadFile(path.join(__dirname, "../renderer/index.html"));
    if (openDevTool) mainWindow.webContents.openDevTools();

    logWebContents(mainWindow);
  }

  // Tiến trình phụ (GPU, network service, tiện ích...) bị crash không làm
  // chết app chính, nhưng vẫn nên ghi log để biết nguyên nhân nếu launcher
  // có dấu hiệu bất ổn trong lúc giải nén/tải.
  app.on("child-process-gone", (_event, details) => {
    logger(
      "ERROR",
      `Child process gone: type=${details.type} reason=${details.reason}`,
    );
  });

  app.whenReady().then(() => {
    createWindow();
    registerIpcHandlers(mainWindow);
    setupRendererLogging(mainWindow);

    // Tất cả màn hình
    // const primary = screen.getPrimaryDisplay();
    // logger("INFO", `[screen]: ${JSON.stringify(primary.size)}`);

    // Tự kiểm tra cập nhật lúc khởi động (nếu người dùng không tắt trong Cài
    // đặt) — chỉ KIỂM TRA, không tự tải/cài; renderer quyết định có hỏi
    // người dùng hay không dựa trên config.updateCheck.dismissedVersion.
    // Trễ vài giây để không cạnh tranh băng thông/CPU với lúc cửa sổ đang
    // khởi tạo, và lỗi mạng ở đây không được phép làm hỏng khởi động app.
    setTimeout(() => {
      const config = loadConfig();
      if (config.updateCheck?.checkOnStartup === false) return;
      checkForUpdates().catch((e) =>
        logger(
          "WARN",
          `[updater] Update check failed at startup: ${e?.message}`,
        ),
      );
    }, 5000);
  });

  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") app.quit();
  });
};
