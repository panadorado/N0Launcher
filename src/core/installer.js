const fs = require("fs");
const path = require("path");
const { CancelledError } = require("@xmcl/task");

const undici = require("undici");
const originalUndiciRequest = undici.request;
undici.request = function patchedUndiciRequest(url, opts, handler) {
  if (
    opts &&
    typeof opts === "object" &&
    Object.prototype.hasOwnProperty.call(opts, "throwOnError")
  ) {
    const { throwOnError, ...cleanOpts } = opts;
    return originalUndiciRequest.call(this, url, cleanOpts, handler);
  }
  return originalUndiciRequest.call(this, url, opts, handler);
};

const { t, currentLocale } = require("../i18n");
const PROCESS_LABEL = [
  t("process.labelAlready", currentLocale()),
  t("process.labelPreparing", currentLocale()),
  t("process.labelOriginalMinecraft", currentLocale()),
  t("process.labelLoadingForge", currentLocale()),
  t("process.labelConfigFabric", currentLocale()),
  t("process.labelFinshConfigFabric", currentLocale()),
  t("process.labelDependencyLibraries", currentLocale()),
  t("process.labelDownloadCanceled", currentLocale()),
  t("process.labelInstallationComplete", currentLocale()),
];

const {
  getVersionList,
  installTask,
  installDependenciesTask,
  installForgeTask,
  installNeoForgedTask,
  installFabric,
} = require("@xmcl/installer");
const { Version } = require("@xmcl/core");
const {
  getNetworkOptions,
  fetchVersionListWithFallback,
} = require("./network");

// ─── Kiểm tra version đã cài chưa ───────────────────────────────────────
function isVersionInstalled(gameDir, versionId) {
  if (!versionId) return false;
  const dir = path.join(gameDir, "versions", versionId);
  return (
    fs.existsSync(path.join(dir, `${versionId}.json`)) &&
    fs.existsSync(path.join(dir, `${versionId}.jar`))
  );
}

// ─── Quản lý trạng thái task đang chạy / hủy ───────────────────────────
let activeTask = null;
let cancelRequested = false;

function resetCancelState() {
  cancelRequested = false;
  activeTask = null;
}

function isCancelRequested() {
  return cancelRequested;
}

function cancelInstall() {
  cancelRequested = true;
  if (activeTask) {
    activeTask.cancel();
    return true;
  }
  return false;
}

function registerActiveTask(task) {
  activeTask = task;
}

function unregisterActiveTask(task) {
  if (activeTask === task) activeTask = null;
}

// ─── Helper gọi onProgress cho gọn, tránh lặp lại object literal ──────
function emitProgress(onProgress, phase, percent, label) {
  onProgress({ phase, percent, label });
}

// ─── Chạy 1 task @xmcl/task và map progress của nó về khoảng [start,end] ──
function runTrackedTask(rootTask, onProgress, { start, end, label }) {
  if (cancelRequested) {
    // Người dùng đã bấm "Dừng tải" trong lúc đang chuyển bước (giữa 2 lần
    // gọi runTrackedTask) — không bắt đầu tác vụ mới nữa.
    return Promise.reject(new CancelledError());
  }

  activeTask = rootTask;

  return rootTask
    .startAndWait({
      onUpdate: (task) => {
        if (task !== rootTask) return;
        const total = task.total;
        const ratio =
          total > 0 ? Math.min(1, Math.max(0, task.progress / total)) : 0;
        const percent = Math.round(start + ratio * (end - start));
        emitProgress(
          onProgress,
          "downloading",
          percent,
          total > 0 ? `${label}... (${task.progress}/${total})` : `${label}...`,
        );
      },
    })
    .finally(() => {
      if (activeTask === rootTask) activeTask = null;
    });
}

// ─── Tính netOptions, có gắn javaPath nếu cần (dùng cho Forge/NeoForge) ──
// Forge/NeoForge chạy bước "hậu xử lý" (post-processing — processor jar
// như binpatcher, SpecialSource...) NGAY TRONG LÚC CÀI ĐẶT, không phải
// lúc khởi chạy game. @xmcl/installer spawn java cho bước này với
// `options.java ?? "java"` — fallback về chuỗi "java" trần y hệt MCLC
// nếu không truyền tường minh, nên PHẢI truyền javaPath đã resolve sẵn
// từ launcher.js (trước khi gọi installProfile), nếu không sẽ crash
// "spawn java ENOENT" ngay giữa bước tải Forge trên máy không có java
// trong $PATH của tiến trình app (rất hay gặp trên Linux).
function resolveNetOptions(javaPath) {
  const netOptions = getNetworkOptions();
  const netOptionsWithJava = javaPath
    ? { ...netOptions, java: javaPath }
    : netOptions;
  return { netOptions, netOptionsWithJava };
}

// ─── Factory tạo task cài loader — gom forge/neoforge vì logic gọi
// runTrackedTask sau đó giống hệt nhau, chỉ khác cách build task ───────
const LOADER_TASK_FACTORIES = {
  forge: (profile, gameDir, netOptionsWithJava) =>
    installForgeTask(
      { version: profile.loaderVersion, mcversion: profile.gameVersion },
      gameDir,
      netOptionsWithJava,
    ),
  neoforge: (profile, gameDir, netOptionsWithJava) =>
    installNeoForgedTask(
      "neoforge",
      profile.loaderVersion,
      gameDir,
      netOptionsWithJava,
    ),
};

// ─── Cài riêng Fabric (không dùng @xmcl/task nên không qua runTrackedTask) ──
async function installFabricLoader(profile, gameDir, onProgress, weights) {
  emitProgress(onProgress, "downloading", weights.start, PROCESS_LABEL[4]);
  const versionId = await installFabric({
    minecraftVersion: profile.gameVersion,
    version: profile.loaderVersion,
    minecraft: gameDir,
  });
  emitProgress(onProgress, "downloading", weights.end, PROCESS_LABEL[5]);
  return versionId;
}

// ─── Cài loader (forge/neoforge/fabric) theo profile, trả về versionId ────
async function installLoader(
  profile,
  gameDir,
  netOptionsWithJava,
  onProgress,
  weights,
) {
  const { loader } = profile;

  if (loader === "fabric") {
    return installFabricLoader(profile, gameDir, onProgress, weights);
  }

  const taskFactory = LOADER_TASK_FACTORIES[loader];
  if (!taskFactory) {
    throw new Error(`Loader not supported: ${loader}`);
  }

  return runTrackedTask(
    taskFactory(profile, gameDir, netOptionsWithJava),
    onProgress,
    { start: weights.start, end: weights.end, label: PROCESS_LABEL[3] },
  );
}

async function installProfile(
  profile,
  gameDir,
  onProgress = () => {},
  javaPath = null,
) {
  fs.mkdirSync(gameDir, { recursive: true });

  const isVanilla = profile.loader === "vanilla";

  const existingVersionId = isVanilla
    ? profile.gameVersion
    : profile.installedVersionId;

  if (existingVersionId && isVersionInstalled(gameDir, existingVersionId)) {
    emitProgress(onProgress, "installing", 100, PROCESS_LABEL[0]);
    return existingVersionId;
  }

  resetCancelState();
  emitProgress(onProgress, "installing", 0, PROCESS_LABEL[1]);

  const vanillaWeightEnd = isVanilla ? 40 : 20;
  const loaderWeightEnd = isVanilla
    ? vanillaWeightEnd
    : profile.loader === "fabric"
      ? vanillaWeightEnd + 10
      : 70;

  let versionId;

  try {
    const { netOptions, netOptionsWithJava } = resolveNetOptions(javaPath);

    const vanillaMeta = (
      await fetchVersionListWithFallback(getVersionList)
    ).versions.find((v) => v.id === profile.gameVersion);

    if (vanillaMeta) {
      await runTrackedTask(
        installTask(vanillaMeta, gameDir, netOptions),
        onProgress,
        {
          start: 0,
          end: vanillaWeightEnd,
          label: PROCESS_LABEL[2],
        },
      );
    }

    if (isVanilla) {
      versionId = profile.gameVersion;
    } else {
      versionId = await installLoader(
        profile,
        gameDir,
        netOptionsWithJava,
        onProgress,
        { start: vanillaWeightEnd, end: loaderWeightEnd },
      );
    }

    const resolved = await Version.parse(gameDir, versionId);
    await runTrackedTask(
      installDependenciesTask(resolved, netOptions),
      onProgress,
      {
        start: loaderWeightEnd,
        end: 100,
        label: PROCESS_LABEL[6],
      },
    );
  } catch (e) {
    if (e instanceof CancelledError) {
      emitProgress(onProgress, "cancelled", 0, PROCESS_LABEL[7]);
      throw new Error("Download stopped as requested.");
    }
    throw e;
  }

  emitProgress(onProgress, "installing", 100, PROCESS_LABEL[8]);

  return versionId;
}

module.exports = {
  installProfile,
  cancelInstall,
  isCancelRequested,
  resetCancelState,
  registerActiveTask,
  unregisterActiveTask,
};
