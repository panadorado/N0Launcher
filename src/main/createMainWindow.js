const { BrowserWindow, session, nativeTheme } = require("electron");
const { registerIpcHandlers } = require("../controller/ipc");
const { loadConfig, saveConfig } = require("../core/config");
const { offerDataMigration } = require("../core/dataLayout");
const { checkForUpdates } = require("../core/updater");
const {
  isInsideInstallDir,
  warnUnsafeGameDir,
} = require("../core/gameDirGuard");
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
  const w = 1280,
    h = 750;
  function createWindow() {
    mainWindow = new BrowserWindow({
      width: w,
      height: h,
      minWidth: w,
      minHeight: h,
      autoHideMenuBar: true,
      // Bỏ thanh tiêu đề của hệ điều hành, launcher tự vẽ. macOS giữ 3 nút tròn.
      ...(process.platform === "darwin"
        ? { titleBarStyle: "hidden" }
        : { frame: false }),
      // Chỉ hiện cửa sổ khi đã vẽ xong, tránh khung trắng lúc mở.
      show: false,
      backgroundColor: "#101418",
      webPreferences: {
        devTools: openDevTool,
        preload: path.join(__dirname, "../preload/index.js"),
        nodeIntegration: false,
        contextIsolation: true,
      },
      icon: path.join(__dirname, "../assets/N0Launcher.png"),
    });

    mainWindow.once("ready-to-show", () => mainWindow?.show());

    const { webRequest } = session.defaultSession;
    webRequest.onHeadersReceived((details, callback) => CSP(details, callback));

    mainWindow.loadFile(path.join(__dirname, "../renderer/index.html"));
    if (openDevTool) mainWindow.webContents.openDevTools();

    logWebContents(mainWindow);

    // global.mainWindowRef = mainWindow;
    // mainWindow.on("closed", () => {
    //   if (global.mainWindowRef === mainWindow) global.mainWindowRef = null;
    // });
    mainWindow.on("closed", () => (mainWindow = null));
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

  // hoặc
  // Tắt GPU chỉ trên Linux (máy ảo/driver lỗi); trên Windows/macOS render bằng
  // phần mềm làm giao diện mở chậm và giật.
  if (process.platform === "linux") {
    app.commandLine.appendSwitch("disable-gpu");
    app.commandLine.appendSwitch("disable-gpu-compositing");
  }
  app.whenReady().then(() => {
    // Cửa sổ phụ (Modrinth, hộp thoại hệ thống) dùng thanh tiêu đề tối.
    nativeTheme.themeSource = "dark";
    // Phải chạy trước khi giao diện đọc cấu hình.
    offerDataMigration(loadConfig, saveConfig);
    createWindow();
    registerIpcHandlers(mainWindow);
    setupRendererLogging(mainWindow);

    // Người đã lỡ để game trong thư mục launcher: nhắc chuyển đi.
    const { root } = loadConfig();
    if (isInsideInstallDir(root)) warnUnsafeGameDir(mainWindow, root);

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
    // Thoát hẳn cả trên macOS: launcher không tạo lại cửa sổ khi bấm icon Dock.
    app.quit();
  });
};
