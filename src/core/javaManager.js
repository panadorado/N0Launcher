const fs = require("fs");
const path = require("path");
const { execFile } = require("child_process");
const { app } = require("electron");
const { CancelledError } = require("@xmcl/task");
const {
  fetchJavaRuntimeManifest,
  installJavaRuntimeTask,
} = require("@xmcl/installer");
const {
  isCancelRequested,
  registerActiveTask,
  unregisterActiveTask,
} = require("./installer");
const { getNetworkOptions } = require("./network");

const { t, currentLocale } = require("../i18n");
const JAVA_LABEL = [
  t("java.labelDownloading", currentLocale()),
  t("java.labelFinish", currentLocale()),
];
// Chuyển sang đây từ launcher.js (thay vì launcher.js require ngược lại
// javaManager.js) để tránh phụ thuộc vòng: ensureJavaRuntime bên dưới cần
// hàm này để tự kiểm tra xem bản Java ĐÃ CÀI SẴN có thực sự đủ major version
// yêu cầu hay không, chứ không chỉ dựa vào việc file đã tồn tại.
function parseJavaMajorVersion(versionOutput) {
  const match = versionOutput.match(/version "(\d+)(?:\.(\d+))?/);
  if (!match) return null;
  const first = parseInt(match[1], 10);
  if (first === 1 && match[2]) return parseInt(match[2], 10);
  return first;
}

function getInstalledJavaMajorVersion(javaPath) {
  return new Promise((resolve) => {
    execFile(javaPath, ["-version"], (err, stdout, stderr) => {
      if (err) return resolve(null);
      resolve(parseJavaMajorVersion(`${stdout}\n${stderr}`));
    });
  });
}

function javaRuntimeDir(component) {
  return path.join(app.getPath("userData"), "java", component);
}

function javaExecutablePath(component, { windowed = true } = {}) {
  const dir = javaRuntimeDir(component);
  if (process.platform === "win32") {
    return path.join(dir, "bin", windowed ? "javaw.exe" : "java.exe");
  }
  if (process.platform === "darwin")
    return path.join(dir, "jre.bundle", "Contents", "Home", "bin", "java");
  return path.join(dir, "bin", "java");
}

function resolveAbsoluteJavaPath(javaCmd) {
  return new Promise((resolve) => {
    if (path.isAbsolute(javaCmd)) return resolve(javaCmd);
    const finder = process.platform === "win32" ? "where" : "which";
    execFile(finder, [javaCmd], (err, stdout) => {
      if (err || !stdout?.trim()) return resolve(null);
      // "where" trên Windows có thể trả nhiều dòng, lấy dòng đầu
      resolve(stdout.trim().split(/\r?\n/)[0]);
    });
  });
}

function isJavaRuntimeInstalled(component) {
  return fs.existsSync(javaExecutablePath(component));
}

function guessJavaComponent(requiredJavaMajor) {
  if (requiredJavaMajor >= 25) return "java-runtime-epsilon"; // Minecraft 26.1+
  if (requiredJavaMajor >= 21) return "java-runtime-delta";
  if (requiredJavaMajor >= 17) return "java-runtime-gamma";
  if (requiredJavaMajor >= 16) return "java-runtime-alpha";
  return "jre-legacy";
}

// `requiredMajor` (tuỳ chọn): nếu component ĐÃ cài sẵn nhưng bản Java bên
// trong lại KHÔNG đủ major version yêu cầu (Mojang có thể cập nhật nội dung
// của cùng 1 component sang Java version mới hơn theo thời gian — ví dụ
// "java-runtime-delta" hôm nay là Java 21, nhưng bản cài trước đó của người
// dùng có thể chỉ là Java 17), xoá bản cũ và tải lại thay vì dùng mãi bản cũ
// không tương thích rồi báo lỗi launch mỗi lần.
async function ensureJavaRuntime(
  component,
  onProgress = () => {},
  requiredMajor = null,
) {
  if (isJavaRuntimeInstalled(component)) {
    const versionCheckPath = javaExecutablePath(component, { windowed: false });
    if (!requiredMajor) return javaExecutablePath(component);

    const installedMajor = await getInstalledJavaMajorVersion(versionCheckPath);
    if (installedMajor && installedMajor >= requiredMajor)
      return javaExecutablePath(component);

    console.warn(
      `[javaManager] Java runtime '${component}' is installed (Java ${installedMajor}) but does not meet the Java ${requiredMajor}+ requirement — removing and downloading a new version.`,
    );
    try {
      fs.rmSync(javaRuntimeDir(component), { recursive: true, force: true });
    } catch (e) {
      console.error(
        `[javaManager] Unable to remove the old Java version '${component}':`,
        e?.message,
      );
    }
  }

  if (isCancelRequested()) throw new CancelledError();

  onProgress({
    phase: "downloading",
    percent: 0,
    label: `${JAVA_LABEL[0]} (${component})...`,
  });

  const netOptions = getNetworkOptions();
  const manifest = await fetchJavaRuntimeManifest({
    target: component,
    ...netOptions,
  });
  const destination = javaRuntimeDir(component);
  fs.mkdirSync(destination, { recursive: true });

  const rootTask = installJavaRuntimeTask({
    destination,
    manifest,
    ...netOptions,
  });
  registerActiveTask(rootTask);

  try {
    await rootTask.startAndWait({
      onUpdate: (task) => {
        if (task !== rootTask) return;
        const total = task.total;
        const ratio =
          total > 0 ? Math.min(1, Math.max(0, task.progress / total)) : 0;
        const percent = Math.round(ratio * 100);
        onProgress({
          phase: "downloading",
          percent,
          label:
            total > 0
              ? `${JAVA_LABEL[0]} (${component})... (${task.progress}/${total})`
              : `${JAVA_LABEL[0]} (${component})...`,
        });
      },
    });
  } catch (e) {
    if (e instanceof CancelledError) throw e;
    throw new Error(`Unable to download Java (${component}): ${e.message}`);
  } finally {
    unregisterActiveTask(rootTask);
  }

  if (process.platform !== "win32") {
    try {
      fs.chmodSync(javaExecutablePath(component), 0o755);
    } catch (e) {
      /* bỏ qua nếu không set được */
    }
  }

  onProgress({
    phase: "downloading",
    percent: 100,
    label: `${JAVA_LABEL[1]} (${component}).`,
  });

  return javaExecutablePath(component);
}

module.exports = {
  ensureJavaRuntime,
  isJavaRuntimeInstalled,
  javaExecutablePath,
  javaRuntimeDir,
  guessJavaComponent,
  getInstalledJavaMajorVersion,
  parseJavaMajorVersion,
  resolveAbsoluteJavaPath,
};
