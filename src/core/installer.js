const fs = require("fs");
const path = require("path");
const { CancelledError } = require("@xmcl/task");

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
  createDefaultNodeInstallRuntime,
  executeInstallManifest,
  executeInstallWorkflow,
  ProgressTrackerMultiple,
  resolveMinecraftVersionJsonInstallFile,
  resolveMinecraftJarInstallFile,
  resolveLibraryInstallFiles,
  resolveAssetMetadataInstallManifest,
  resolveAssetObjectInstallFiles,
  resolveForgeArtifactVersion,
  resolveForgeInstallerFile,
  resolveNeoForgedInstallerFile,
  createModernForgeInstallWorkflow,
  createFabricInstallWorkflow,
} = require("@xmcl/installer");
const { Version, MinecraftFolder } = require("@xmcl/core");
const {
  getNetworkOptions,
  fetchVersionListWithFallback,
} = require("./network");

const MAX_DOWNLOADS = 16;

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

// ─── Chạy 1 bước cài đặt và đổi tiến độ tải về khoảng [start,end] ──────
// `work` nhận runtime tải/kiểm tra file và tín hiệu huỷ của @xmcl/installer.
async function runStep({ label, start, end }, onProgress, work) {
  if (cancelRequested) throw new CancelledError();

  const controller = new AbortController();
  const task = { cancel: () => controller.abort() };
  activeTask = task;
  const tracker = new ProgressTrackerMultiple();
  const { dispatcher } = getNetworkOptions();
  const runtime = createDefaultNodeInstallRuntime({
    dispatcher,
    tracker,
    signal: controller.signal,
    maxConcurrency: MAX_DOWNLOADS,
  });
  const report = () => {
    const count = tracker.trackers.length;
    if (!count) return;
    const done = tracker.trackers.filter((item) => item.done).length;
    const ratio = tracker.total > 0 ? tracker.progress / tracker.total : done / count;
    emitProgress(
      onProgress,
      "downloading",
      Math.round(start + Math.min(1, Math.max(0, ratio)) * (end - start)),
      `${label}... (${done}/${count})`,
    );
  };
  emitProgress(onProgress, "downloading", start, `${label}...`);
  const timer = setInterval(report, 200);

  try {
    return await work(runtime, controller.signal);
  } catch (e) {
    if (cancelRequested || controller.signal.aborted) throw new CancelledError();
    throw e;
  } finally {
    clearInterval(timer);
    if (activeTask === task) activeTask = null;
  }
}

function downloadFiles(id, files, runtime, signal) {
  return executeInstallManifest(
    { schemaVersion: 1, tasks: [{ id, type: "files", files }] },
    runtime,
    { signal },
  );
}

// ─── Minecraft gốc: version json -> client jar ──────────────────────────
function installMinecraft(meta, folder, net, onProgress, weights) {
  return runStep({ ...weights, label: PROCESS_LABEL[2] }, onProgress, async (runtime, signal) => {
    await downloadFiles("version-json", [resolveMinecraftVersionJsonInstallFile(meta, folder, net)], runtime, signal);
    const jar = resolveMinecraftJarInstallFile(await Version.parse(folder.root, meta.id), net);
    if (jar) await downloadFiles("version-jar", [jar], runtime, signal);
  });
}

// ─── Thư viện + assets của 1 version (gốc hoặc đã cài loader) ──────────
function installDependencies(versionId, folder, net, onProgress, weights) {
  return runStep({ ...weights, label: PROCESS_LABEL[6] }, onProgress, async (runtime, signal) => {
    const resolved = await Version.parse(folder.root, versionId);
    await downloadFiles("libraries", resolveLibraryInstallFiles(resolved.libraries, folder, net), runtime, signal);
    await executeInstallManifest(resolveAssetMetadataInstallManifest(resolved, folder, net), runtime, { signal });
    await downloadFiles("assets", await resolveAssetObjectInstallFiles(resolved, folder, net), runtime, signal);
  });
}

// ─── Cài loader (forge/neoforge/fabric) theo profile, trả về versionId ────
function installLoader(profile, folder, javaPath, net, onProgress, weights) {
  const { loader, gameVersion, loaderVersion } = profile;
  if (!["forge", "neoforge", "fabric"].includes(loader)) {
    throw new Error(`Loader not supported: ${loader}`);
  }
  const label = PROCESS_LABEL[loader === "fabric" ? 4 : 3];

  return runStep({ ...weights, label }, onProgress, async (runtime, signal) => {
    if (loader === "fabric") {
      const workflow = createFabricInstallWorkflow({
        minecraftVersion: gameVersion,
        version: loaderVersion,
        minecraft: folder.root,
        fetch: net.fetch,
      });
      return executeInstallWorkflow(workflow, runtime, { signal });
    }

    const installOptions = { mavenHost: net.mavenHost, fetch: net.fetch, signal, side: "client" };
    const artifactVersion =
      loader === "forge" ? resolveForgeArtifactVersion(gameVersion, loaderVersion) : loaderVersion;
    const { file } =
      loader === "forge"
        ? resolveForgeInstallerFile(artifactVersion, undefined, folder, installOptions)
        : await resolveNeoForgedInstallerFile("neoforge", loaderVersion, folder, installOptions);
    const workflow = createModernForgeInstallWorkflow({
      id: `${loader}-${artifactVersion}`,
      minecraft: folder,
      minecraftVersion: gameVersion,
      installer: file,
      artifactVersion,
      // Bước hậu xử lý của Forge/NeoForge chạy java ngay khi cài.
      java: javaPath || "java",
      installOptions,
    });
    const { version } = await executeInstallWorkflow(workflow, runtime, { signal });
    return version;
  });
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

  const marked = path.join(
    gameDir,
    `.n0-installing-${profile.loader}-${String(profile.gameVersion).replace(/[^\w.-]/g, "_")}`,
  );
  const unfinished = fs.existsSync(marked);

  if (!unfinished && existingVersionId && isVersionInstalled(gameDir, existingVersionId)) {
    emitProgress(onProgress, "installing", 100, PROCESS_LABEL[0]);
    return existingVersionId;
  }

  resetCancelState();
  emitProgress(onProgress, "installing", 0, PROCESS_LABEL[1]);
  fs.writeFileSync(marked, "");

  const vanillaWeightEnd = isVanilla ? 40 : 20;
  const loaderWeightEnd = isVanilla
    ? vanillaWeightEnd
    : profile.loader === "fabric"
      ? vanillaWeightEnd + 10
      : 70;

  let versionId;

  try {
    const net = getNetworkOptions();
    const folder = MinecraftFolder.from(gameDir);

    const vanillaMeta = (
      await fetchVersionListWithFallback(getVersionList)
    ).versions.find((v) => v.id === profile.gameVersion);

    if (vanillaMeta) {
      await installMinecraft(vanillaMeta, folder, net, onProgress, {
        start: 0,
        end: vanillaWeightEnd,
      });
    }

    versionId = isVanilla
      ? profile.gameVersion
      : await installLoader(profile, folder, javaPath, net, onProgress, {
          start: vanillaWeightEnd,
          end: loaderWeightEnd,
        });

    await installDependencies(versionId, folder, net, onProgress, {
      start: loaderWeightEnd,
      end: 100,
    });
  } catch (e) {
    if (e instanceof CancelledError) {
      emitProgress(onProgress, "cancelled", 0, PROCESS_LABEL[7]);
      throw new Error("Download stopped as requested.");
    }
    throw e;
  }

  fs.rmSync(marked, { force: true });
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
  runStep,
};
