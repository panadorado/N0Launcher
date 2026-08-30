const { app } = require("electron");

// ====================== KHỞI TẠO LOGGER ======================
const logger = require("../utils/logger");
const createMainWindow = require("./createMainWindow");

// ====================== Bắt lỗi process ======================
process.on("uncaughtException", (err) =>
  logger("ERROR", `Uncaught Exception: ${err.message}\n${err.stack}`),
);
process.on("unhandledRejection", (reason) =>
  logger("ERROR", `Unhandled Rejection: ${reason}`),
);

// Yêu cầu khóa single instance
const gotTheLock = app.requestSingleInstanceLock();
const openDevTool = false; // bật mode tooldev

if (!gotTheLock) app.quit();
else createMainWindow(app, openDevTool);
