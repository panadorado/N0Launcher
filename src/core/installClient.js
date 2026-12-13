// Phía tiến trình chính của installWorker.js. Mỗi tác vụ chạy trong một tiến
// trình riêng và bị đóng khi xong, nên bộ nhớ được trả lại ngay.
const path = require("path");
const { app, utilityProcess } = require("electron");

const CANCEL_GRACE_MS = 5000;
const STOPPED = "Download stopped as requested.";

let child = null;
let cancelRequested = false;
let killTimer = null;

function appInfo() {
  const paths = {};
  for (const name of ["userData", "logs", "temp", "home", "appData", "exe"]) {
    try {
      paths[name] = app.getPath(name);
    } catch (e) {
      /* đường dẫn không có trên hệ này */
    }
  }
  return JSON.stringify({
    paths,
    appPath: app.getAppPath(),
    version: app.getVersion(),
    name: app.getName(),
    isPackaged: app.isPackaged,
  });
}

function rebuildError({ name, message, errors }) {
  const error = new Error(message);
  if (name) error.name = name;
  if (errors) error.errors = errors.map((text) => new Error(text));
  return error;
}

function run(op, args, onProgress = () => {}) {
  if (cancelRequested) return Promise.reject(new Error(STOPPED));

  return new Promise((resolve, reject) => {
    const worker = utilityProcess.fork(path.join(__dirname, "installWorker.js"), [], {
      serviceName: "N0Launcher Installer",
      env: { ...process.env, N0_APP_INFO: appInfo() },
    });
    child = worker;
    let settled = false;

    const settle = (fn, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(killTimer);
      if (child === worker) child = null;
      worker.kill();
      fn(value);
    };

    worker.on("message", (message) => {
      if (message.type === "progress") onProgress(message.progress);
      else if (message.type === "result") settle(resolve, message.result);
      else
        settle(reject, cancelRequested ? new Error(STOPPED) : rebuildError(message.error));
    });
    worker.on("exit", (code) => {
      settle(
        reject,
        new Error(
          cancelRequested
            ? STOPPED
            : `The download process stopped unexpectedly (code ${code}). Press Start to try again.`,
        ),
      );
    });
    worker.postMessage({ op, args });
  });
}

function cancelInstall() {
  cancelRequested = true;
  const worker = child;
  if (!worker) return false;
  worker.postMessage({ type: "cancel" });
  // Bước không huỷ được (vd. Fabric) thì đóng hẳn tiến trình sau vài giây.
  killTimer = setTimeout(() => worker.kill(), CANCEL_GRACE_MS);
  return true;
}

module.exports = {
  installProfile: (profile, gameDir, onProgress, javaPath = null) =>
    run("install", [profile, gameDir, javaPath], onProgress),
  ensureJavaRuntime: (component, onProgress, requiredMajor) =>
    run("java", [component, requiredMajor], onProgress),
  cancelInstall,
  isCancelRequested: () => cancelRequested,
  resetCancelState: () => {
    cancelRequested = false;
  },
};
