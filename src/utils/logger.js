const path = require("path");
const fs = require("fs");
const os = require("os");
const { app } = require("electron");

// Giữ console gốc để tránh đệ quy
const originalConsole = {
  log: console.log,
  warn: console.warn,
  error: console.error,
  info: console.info,
  debug: console.debug,
};

const LOGGER_TYPE = "EWID";

// Dùng thư mục logs chuẩn của Electron (luôn có quyền ghi, không phụ thuộc
// launcher được cài ở đâu) thay vì dò ngược __dirname — cách cũ có thể trỏ
// vào Program Files khi đóng gói, nơi tiến trình không có quyền ghi.
// app.getPath('logs') có thể ném lỗi nếu gọi trước khi app 'ready' (ví dụ
// một exception xảy ra rất sớm khi khởi động) — fallback về thư mục tạm để
// logger không bao giờ là nguyên nhân khiến launcher crash.
function getLogFilePath(level, dateTime) {
  let dir;
  try {
    dir = app.getPath("logs");
  } catch (e) {
    dir = path.join(os.tmpdir(), "N0Launcher-logs");
  }
  return path.join(dir, `${level}-${dateTime}.log`);
}

function ensureDirectoryExistence(filePath) {
  const dirname = path.dirname(filePath);
  if (!fs.existsSync(dirname)) {
    fs.mkdirSync(dirname, { recursive: true });
  }
}

const queued = new Map();
let writing = false;

function enqueue(file, line) {
  queued.set(file, (queued.get(file) || "") + line);
  if (!writing) flush();
}

function flush() {
  const next = queued.entries().next().value;
  writing = !!next;
  if (!next) return;
  const [file, data] = next;
  queued.delete(file);
  fs.appendFile(file, data, (err) => {
    if (err) originalConsole.error(`[LOGGER] Lỗi ghi file: ${err.message}`);
    flush();
  });
}

// App thoát khi còn dòng chưa ghi (vd. lỗi ngay trước khi đóng).
process.on("exit", () => {
  for (const [file, data] of queued) {
    try {
      fs.appendFileSync(file, data);
    } catch (e) {
      /* thoát rồi, không làm gì được */
    }
  }
});

// Không bao giờ ghi token đăng nhập vào file log.
function redact(text) {
  return String(text)
    .replace(/(--accessToken\s+|accessToken=|"access_token"\s*:\s*"|"refresh_token"\s*:\s*")[^\s"]+/g, "$1***")
    .replace(/eyJ[\w-]+\.[\w-]+\.[\w-]+/g, "***");
}

function _isEnableLog(char) {
  return LOGGER_TYPE.toUpperCase().indexOf(char) !== -1;
}

function logger(level, message, printToConsole = true) {
  const timestamp = new Date().toISOString();
  const dateTime = new Date()
    .toLocaleDateString("en-US", {
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      timeZone: "Asia/Ho_Chi_Minh",
    })
    .replace(/\//g, "_");

  const logFilePath = getLogFilePath(level, dateTime);

  ensureDirectoryExistence(logFilePath);

  const logMessage = `[${timestamp}]: [${level}] ${redact(message)}\n`;

  // Ghi file (xếp hàng, không chặn tiến trình: game in ra rất nhiều dòng)
  enqueue(logFilePath, logMessage);

  // In console (sử dụng console gốc để tránh recursion)
  if (printToConsole) {
    switch (level) {
      case "ERROR":
        if (_isEnableLog("E")) originalConsole.error(logMessage.trim());
        break;
      case "WARN":
        if (_isEnableLog("W")) originalConsole.warn(logMessage.trim());
        break;
      case "INFO":
        if (_isEnableLog("I")) originalConsole.log(logMessage.trim());
        break;
      case "DEBUG":
        if (_isEnableLog("D")) originalConsole.log(logMessage.trim());
        break;
      default:
        originalConsole.log(logMessage.trim());
    }
  }
}

function logMessage(args) {
  const msg = args
    .map((a) =>
      typeof a === "object" && a !== null
        ? JSON.stringify(serialize(a), null, 2)
        : a,
    )
    .join(" ");

  // Bỏ qua các deprecation warning
  if (
    msg.includes("DeprecationWarning") ||
    msg.includes("DEP0040") ||
    msg.includes("punycode")
  )
    return "";

  return msg;
}

function serialize(value) {
  if (value instanceof Error) {
    const base = {
      name: value.name,
      message: value.message,
      stack: value.stack,
    };
    if (value.cause) base.cause = serialize(value.cause);
    if (Array.isArray(value.errors)) {
      // AggregateError.errors — danh sách các lỗi con gộp lại.
      base.errors = value.errors.map(serialize);
    }
    return base;
  }
  return value;
}

// Override console
console.log = (...args) => logger("INFO", logMessage(args));
console.info = (...args) => logger("INFO", logMessage(args));
console.warn = (...args) => logger("WARN", logMessage(args));
console.error = (...args) => logger("ERROR", logMessage(args));
console.debug = (...args) => logger("DEBUG", logMessage(args));

module.exports = logger;
