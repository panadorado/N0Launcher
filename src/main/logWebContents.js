const LOGMSG = [
  "Cửa sổ chính tạm thời không phản hồi (có thể do tác vụ giải nén/tải nặng đang chạy).",
  "Cửa sổ chính đã phản hồi trở lại.",
];

module.exports = function (mainWindow) {
  mainWindow.webContents.on("render-process-gone", (_event, details) => {
    logger(
      "ERROR",
      `Renderer process gone: reason=${details.reason} exitCode=${details.exitCode}`,
    );
    if (
      details.reason !== "clean-exit" &&
      mainWindow &&
      !mainWindow.isDestroyed()
    ) {
      mainWindow.reload();
    }
  });

  mainWindow.webContents.on("unresponsive", () => logger("WARN", LOGMSG[0]));

  mainWindow.webContents.on("responsive", () => logger("INFO", LOGMSG[1]));

  return mainWindow;
};
