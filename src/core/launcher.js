const { app } = require("electron");
const { Client } = require("minecraft-launcher-core");
const fs = require("fs");
const path = require("path");
const { Version } = require("@xmcl/core");
const { loadConfig, saveConfig } = require("./config");
const {
  findProfile,
  ensureProfileDir,
  getProfileGameDir,
} = require("./profiles");
const {
  installProfile,
  ensureJavaRuntime,
  isCancelRequested,
  resetCancelState,
} = require("./installClient");
const { planRam, listEnabledMods } = require("./ram");
const {
  guessJavaComponent,
  getInstalledJavaMajorVersion,
  resolveAbsoluteJavaPath,
} = require("./javaManager");
const { buildForgeModulePathArgs } = require("./helper"); // Để helper.js được load, patch Handler, nhưng không cần import gì
const authLibInject = require("../services/authLibInject");

const { t, currentLocale } = require("../i18n");
const LAUNCHER_LABEL = [
  t("launcher.labelDownloading", currentLocale()),
  t("launcher.labelExtracting", currentLocale()),
  t("launcher.labelGameRunning", currentLocale()),
  t("launcher.labelGameStopped", currentLocale()),
  t("launcher.labelJavaIncompatible", currentLocale()),
  t("launcher.labelLaunching", currentLocale()),
  t("launcher.labelLaunchGame", currentLocale()),
];

let lastDebugMessage = "";
const launcher = new Client();

const MODDED_JVM_COMPAT_ARGS = [
  "--add-opens",
  "java.base/java.lang.invoke=ALL-UNNAMED",
  "--add-opens",
  "java.base/java.lang.invoke=cpw.mods.securejarhandler",
  "--add-opens",
  "java.base/java.util.jar=ALL-UNNAMED",
  "--add-opens",
  "java.base/java.lang=ALL-UNNAMED",
  "--add-opens",
  "java.base/java.nio.channels=ALL-UNNAMED",
  "--add-opens",
  "java.base/java.util=ALL-UNNAMED",
  "--add-exports",
  "java.base/sun.security.util=ALL-UNNAMED",
  "--add-exports",
  "jdk.naming.dns/com.sun.jndi.dns=java.naming",
];

function estimateRequiredJavaMajor(mcVersion) {
  const version = String(mcVersion || "").trim();
  if (!version) return 8;

  const parts = version.split(".").map((n) => parseInt(n, 10) || 0);
  const [major = 0, minor = 0, patch = 0] = parts;

  // Định dạng mới từ 2026: 26.1, 26.2, ...
  if (major >= 26) return 25;

  // Định dạng cũ 1.x
  if (major !== 1) return 8; // fallback an toàn

  // 1.20.5+ → Java 21
  if (minor > 20 || (minor === 20 && patch >= 5)) return 21;

  // 1.18 – 1.20.4 → Java 17
  if (minor >= 18) return 17;

  // 1.17.x → Java 16
  if (minor >= 17) return 16;

  // ≤ 1.16.5
  return 8;
}

// Minecraft/Forge trước 1.13 khởi động qua net.minecraft.launchwrapper.Launch,
// vốn ép kiểu system classloader về java.net.URLClassLoader — cách này VỠ
// HẲN trên Java 9+ (JDK 9 đổi AppClassLoader mặc định, không còn kế thừa
// URLClassLoader nữa), ném ClassCastException ngay khi khởi động, không phải
// lỗi "thiếu tính năng" có thể bỏ qua. Vì vậy các bản này bắt buộc CHÍNH XÁC
// Java 8 — không chỉ "Java 8 trở lên" như các version khác — kể cả khi máy
// đã có sẵn Java mới hơn (17/21/25...) vẫn phải dùng đúng Java 8.
// Trả về null nếu không có giới hạn trên (Java mới hơn vẫn dùng được).
/**
 * Trả về Java major version tối đa khuyến nghị.
 * null = không giới hạn (dùng Java mới nhất tương thích minimum là được)
 */
function estimateMaxCompatibleJavaMajor(mcVersion, loader = null) {
  const version = String(mcVersion || "").trim();
  if (!version) return 8;

  const parts = version.split(".").map((n) => parseInt(n, 10) || 0);
  const [major = 0, minor = 0, patch = 0] = parts;

  // Định dạng mới 26.x
  if (major >= 26) return null;

  if (major !== 1) return 8;

  const isForgeFamily =
    !loader || ["forge", "neoforge"].includes(String(loader).toLowerCase());

  // === Bắt buộc Java 8 ===
  if (minor <= 12) return 8;
  if (isForgeFamily && minor < 17) return 8; // 1.13–1.16.5 Forge

  // === Forge 1.17 – 1.20.4: nên giữ Java 17 ===
  if (isForgeFamily && minor >= 17 && minor <= 20) {
    // 1.20.5+ đã chuyển sang Java 21
    if (minor === 20 && patch >= 5) return null; // hoặc 21
    return 17;
  }

  // NeoForge / Forge mới / Fabric / Vanilla hiện đại
  return null;
}

function getMclcHandlerClass() {
  const cacheKey = Object.keys(require.cache).find((key) => {
    const normalized = key.replace(/\\/g, "/");
    return (
      normalized.includes("minecraft-launcher-core") &&
      normalized.endsWith("/handler.js")
    );
  });
  return cacheKey ? require.cache[cacheKey].exports : null;
}

const Handler = getMclcHandlerClass();

if (Handler) {
  const originalGetAssets = Handler.prototype.getAssets;

  const countAssetObjects = (assetDirectory) => {
    const objectsDir = path.join(assetDirectory, "objects");
    if (!fs.existsSync(objectsDir)) return 0;
    let total = 0;
    for (const sub of fs.readdirSync(objectsDir)) {
      const subPath = path.join(objectsDir, sub);
      try {
        if (fs.statSync(subPath).isDirectory()) {
          total += fs.readdirSync(subPath).length;
        }
      } catch (e) {
        console.log(e?.message);
      }
    }
    return total;
  };

  Handler.prototype.getAssets = async function patchedGetAssets(...args) {
    const assetDirectory = path.resolve(
      this.options.overrides.assetRoot ||
        path.join(this.options.root, "assets"),
    );
    const assetId = this.options.version.custom || this.options.version.number;
    const indexPath = path.join(assetDirectory, "indexes", `${assetId}.json`);
    const markerPath = path.join(
      assetDirectory,
      ".n0-verified",
      `${assetId}.json`,
    );

    if (fs.existsSync(markerPath) && fs.existsSync(indexPath)) {
      try {
        const index = JSON.parse(fs.readFileSync(indexPath, "utf8"));
        const marker = JSON.parse(fs.readFileSync(markerPath, "utf8"));
        const expectedCount = new Set(
          Object.values(index.objects).map((obj) => obj.hash),
        ).size;
        const actualCount = countAssetObjects(assetDirectory);

        if (
          marker.expectedCount === expectedCount &&
          actualCount >= expectedCount
        ) {
          this.client.emit(
            "debug",
            `[N0] Assets '${assetId}' were fully validated during the previous session (${actualCount}/${expectedCount} files) — skipping per-file SHA1 matching, comparing counts only.`,
          );
          this.client.emit("progress", {
            type: "assets",
            task: expectedCount,
            total: expectedCount,
          });
          return;
        }
        this.client.emit(
          "debug",
          `[N0] Asset count mismatch (${actualCount}/${expectedCount}) — full re-validation required.`,
        );
      } catch (e) {
        console.log(e?.message);
      }
    }

    await originalGetAssets.apply(this, args);

    try {
      const index = JSON.parse(fs.readFileSync(indexPath, "utf8"));
      fs.mkdirSync(path.dirname(markerPath), { recursive: true });
      fs.writeFileSync(
        markerPath,
        JSON.stringify({
          expectedCount: new Set(
            Object.values(index.objects).map((obj) => obj.hash),
          ).size,
          verifiedAt: new Date().toISOString(),
        }),
      );
    } catch (e) {}
  };
} else {
  console.warn(
    "[N0] Internal handler for minecraft-launcher-core not found in require.cache — skipping asset authentication optimization patch (does not affect core functionality).",
  );
}

function attachProgressListeners(onProgress) {
  launcher.removeAllListeners("progress");
  launcher.removeAllListeners("download-status");
  launcher.removeAllListeners("close");
  launcher.removeAllListeners("data");
  launcher.removeAllListeners("debug");

  launcher.on("debug", (msg) => {
    lastDebugMessage = msg;
    console.log(msg);
  });

  launcher.on("download-status", (e) => {
    const current = e.current ?? 0;
    const total = e.total || 0;
    const percent = total
      ? Math.min(100, Math.round((current / total) * 100))
      : 0;
    onProgress({
      phase: "downloading",
      percent,
      label: `${LAUNCHER_LABEL[0]} (${e.type || "data"})... ${current}/${total}`,
    });
  });

  // Sự kiện giải nén (natives, v.v.) — event này dùng đúng field 'task'/'total'
  launcher.on("progress", (e) => {
    const task = e.task ?? 0;
    const total = e.total || 0;
    const percent = total ? Math.min(100, Math.round((task / total) * 100)) : 0;
    onProgress({
      phase: "extracting",
      percent,
      label: `${LAUNCHER_LABEL[1]} (${e.type || "file"})... ${task}/${total}`,
    });
  });

  launcher.on("data", (data) => {
    console.log("[Minecraft]", data);
    onProgress({ phase: "running", label: LAUNCHER_LABEL[2] });
  });

  // Game đã đóng — log kèm mã thoát để phân biệt đóng bình thường (code 0)
  // với crash (code khác 0, hoặc null nếu bị kill).
  launcher.on("close", (code) => {
    console.log(`[MCLC]: Minecraft đã thoát với mã: ${code}`);
    onProgress({ phase: "closed", code, label: LAUNCHER_LABEL[3] });
  });
}

// Quyết định đường dẫn Java dùng để cài đặt (hậu xử lý Forge/NeoForge) hoặc
// khởi chạy game — dùng chung 1 nguồn logic cho cả 2 thời điểm gọi (trước
// installProfile với số liệu ước lượng, và sau installProfile với số liệu
// chính xác từ resolvedVersion) để tránh lệch pha giữa 2 bước.
// LUÔN trả về 1 đường dẫn Java hợp lệ hoặc ném lỗi rõ ràng — không bao giờ
// trả về falsy, để tránh MCLC/@xmcl/installer tự fallback về chuỗi "java"
// trần rồi ném "spawn java ENOENT" khó hiểu khi PATH của tiến trình app
// không thấy java (rất hay gặp trên Linux khi chạy từ icon desktop).
async function resolveOrDownloadJava({
  requiredJavaMajor,
  maxCompatibleJavaMajor,
  requiredJavaComponent,
  loader,
  config,
  onProgress,
  gameVersionLabel,
}) {
  let javaPathForLaunch = config.javaPath || undefined;

  if (requiredJavaMajor) {
    const javaPathToCheck = config.javaPath || "java";
    const installedJavaMajor =
      await getInstalledJavaMajorVersion(javaPathToCheck);

    const tooOld =
      !installedJavaMajor || installedJavaMajor < requiredJavaMajor;

    let tooNew =
      installedJavaMajor &&
      maxCompatibleJavaMajor != null &&
      installedJavaMajor > maxCompatibleJavaMajor;

    // Với Forge cũ bắt buộc đúng version (không cao hơn)
    if (loader !== "vanilla" && maxCompatibleJavaMajor != null) {
      tooNew = installedJavaMajor !== maxCompatibleJavaMajor;
    }

    if (tooOld || tooNew) {
      if (config.javaPath) {
        throw new Error(
          tooNew
            ? `Java at "${config.javaPath}" is incompatible: Minecraft version "${gameVersionLabel}" uses LaunchWrapper and runs ONLY with Java ${maxCompatibleJavaMajor}; it does not work with the currently selected Java ${installedJavaMajor} (this will cause a ClassCastException at startup). Please change the Java path to Java ${maxCompatibleJavaMajor}, or clear the field to let the launcher automatically download the appropriate Java version.`
            : `Java at "${config.javaPath}" is incompatible: Minecraft version "${gameVersionLabel}" requires Java ${requiredJavaMajor} or higher. Please update the Java path in Settings, or clear the field to let the launcher automatically download the appropriate Java version.`,
        );
      }

      const component =
        requiredJavaComponent || guessJavaComponent(requiredJavaMajor);
      onProgress({
        phase: "installing",
        percent: 0,
        label: `${LAUNCHER_LABEL[4]} ${requiredJavaMajor}...`,
      });
      // Truyền requiredJavaMajor để ensureJavaRuntime tự phát hiện trường hợp
      // component NÀY đã cài trước đó nhưng là bản Java cũ không đủ yêu cầu
      // (vd Mojang cập nhật nội dung "java-runtime-delta" sang Java mới hơn
      // theo thời gian) — thay vì cứ dùng mãi bản cũ rồi báo lỗi launch.
      javaPathForLaunch = await ensureJavaRuntime(
        component,
        onProgress,
        requiredJavaMajor,
      );
    } else if (!config.javaPath) {
      // Java hệ thống được coi là tương thích (tooOld=false, tooNew=false),
      // NHƯNG javaPathToCheck ở trên chỉ là chuỗi "java" trần — việc
      // getInstalledJavaMajorVersion() kiểm tra thành công không đảm bảo
      // MCLC/@xmcl/installer (spawn() trực tiếp, không qua shell) sẽ resolve
      // đúng PATH đó lúc chạy thật (xem ghi chú resolveAbsoluteJavaPath).
      // Chốt lại thành đường dẫn tuyệt đối ngay từ đây để không phụ thuộc
      // PATH nữa.
      javaPathForLaunch = await resolveAbsoluteJavaPath(javaPathToCheck);
    }
  }

  // Lưới an toàn cuối cùng: TUYỆT ĐỐI không để javaPathForLaunch rỗng lọt
  // xuống MCLC/@xmcl/installer.
  if (!javaPathForLaunch) {
    throw new Error(
      "Unable to determine the Java path for launching. Please go to Settings and manually specify the Java path, or try again to let the launcher download Java automatically.",
    );
  }

  return javaPathForLaunch;
}

/**
 * Khởi chạy game theo 1 profile cụ thể (Vanilla/Forge/NeoForge/Fabric).
 * @param {object} account tài khoản đã đăng nhập
 * @param {string} profileId id của profile trong config.profiles
 */
async function launchGame(account, profileId, onProgress = () => {}) {
  resetCancelState();
  const config = loadConfig();
  const profile = findProfile(config, profileId);

  if (!profile)
    throw new Error(
      "The selected configuration was not found. Please select the version again.",
    );

  const gameDir = ensureProfileDir(config, profile);
  // Vanilla: file tải về (versions/libraries/assets) nằm chung ở config.root
  // để không phải tải lại cho từng thư mục; chỉ dữ liệu chơi nằm ở gameDir.
  // Mod loader: giữ như cũ, tất cả nằm trong gameDir.
  const installDir =
    profile.loader === "vanilla" ? getProfileGameDir(config, null) : gameDir;

  onProgress({
    phase: "preparing",
    percent: 0,
    label: LAUNCHER_LABEL[5],
  });

  // Resolve Java SỚM, trước cả khi cài đặt — vì bước hậu xử lý của Forge/
  // NeoForge (processor jar: binpatcher, SpecialSource...) chạy NGAY TRONG
  // LÚC installProfile() (installForgeTask/installNeoForgedTask), không
  // phải lúc khởi chạy. Nếu không truyền java ở đây, @xmcl/installer cũng
  // fallback về chuỗi "java" trần y hệt MCLC → "spawn java ENOENT" giữa
  // bước tải Forge, TRƯỚC CẢ đoạn resolve javaPathForLaunch bên dưới (đoạn
  // đó sẽ không bao giờ chạy tới vì installProfile() đã ném lỗi trước).
  // Dùng estimateRequiredJavaMajor(profile.gameVersion) vì lúc này version
  // chưa được cài, không thể Version.parse() để lấy javaVersion chính xác.
  const earlyRequiredJavaMajor = estimateRequiredJavaMajor(profile.gameVersion);
  const earlyMaxCompatibleJavaMajor = estimateMaxCompatibleJavaMajor(
    profile.gameVersion,
    profile.loader,
  );
  const earlyJavaPath = await resolveOrDownloadJava({
    requiredJavaMajor: earlyRequiredJavaMajor,
    maxCompatibleJavaMajor: earlyMaxCompatibleJavaMajor,
    requiredJavaComponent: null,
    loader: profile.loader,
    config,
    onProgress,
  });

  const versionId = await installProfile(
    profile,
    installDir,
    onProgress,
    earlyJavaPath,
  );

  if (profile.installedVersionId !== versionId) {
    profile.installedVersionId = versionId;
    profile.lastPlayedAt = Date.now();
    saveConfig(config);
  }

  let requiredJavaMajor = null;
  let requiredJavaComponent = null;
  let resolvedVersion = null;

  try {
    resolvedVersion = await Version.parse(installDir, versionId);
    requiredJavaMajor = resolvedVersion.javaVersion?.majorVersion || null;
    requiredJavaComponent = resolvedVersion.javaVersion?.component || null;
  } catch (e) {}

  if (!requiredJavaMajor) {
    requiredJavaMajor = estimateRequiredJavaMajor(profile.gameVersion);
  }
  // Giới hạn TRÊN (nếu có) — riêng cho các bản Forge/Minecraft cũ dùng
  // LaunchWrapper, vốn không chạy được trên Java quá mới dù máy đã có sẵn.
  // Không lấy từ version JSON vì trường này Mojang không công bố "max" —
  // chỉ tự suy luận theo gameVersion.
  const { gameVersion, loader } = profile;
  const maxCompatibleJavaMajor = estimateMaxCompatibleJavaMajor(
    gameVersion,
    loader,
  );

  const javaPathForLaunch = await resolveOrDownloadJava({
    requiredJavaMajor,
    maxCompatibleJavaMajor,
    requiredJavaComponent,
    loader,
    config,
    onProgress,
    gameVersionLabel: profile.gameVersion,
  });

  const versionTypeForLaunch =
    profile.loader === "vanilla"
      ? profile.versionType === "snapshot"
        ? "snapshot"
        : "release"
      : "release";

  let customArgs = [];

  if (loader !== "vanilla") {
    if (requiredJavaMajor !== 8) customArgs.push(...MODDED_JVM_COMPAT_ARGS);

    // Nếu là Forge/NeoForge (1.17+) thì thêm các arg module-path (-p)
    // customArgs.push(`-DlibraryDirectory=${path.join(gameDir, "libraries")}`);

    if (resolvedVersion) {
      // dùng spread thay vì template string
      customArgs.push(...buildForgeModulePathArgs(resolvedVersion, installDir));
    }
  }

  if (account?.meta?.type === "elyby") {
    try {
      const userDataDir = app.getPath("userData");
      const injectorPath = await authLibInject.downloadFile(userDataDir);

      customArgs.push(
        `-javaagent:${injectorPath}=ely.by`,
        `-Dauthlibinjector.mojangNamespace=enabled`,
        `-Dauthlibinjector.noLogFile`,
        `-Dminecraft.accessToken=${account?.access_token}`,
        `-Dminecraft.uuid=${account?.uuid?.replace(/-/g, "")}`,
        `-Dminecraft.username=${account?.name}`,
      );
    } catch (e) {
      console.error(
        "[launcher] Unable to prepare authlib-injector for ely.by:",
        e.message,
      );
      throw new Error(
        `Unable to set up ely.by authentication (authlib-injector): ${e.message}. Please check your network connection and try again.`,
      );
    }
  }

  let effectiveMaxMB = config.memory.max;
  if (config.autoRecommendRam) {
    // Đếm mod ngay lúc khởi chạy để tính cả mod người dùng vừa thêm.
    const plan = planRam(profile, listEnabledMods(gameDir));
    effectiveMaxMB = plan.ramMB;
    onProgress({ phase: "ram", ...plan });
  }
  const effectiveMinMB = Math.min(config.memory.min, effectiveMaxMB);

  const opts = {
    root: installDir,
    version:
      profile.loader === "vanilla"
        ? { number: profile.gameVersion, type: versionTypeForLaunch }
        : {
            number: profile.gameVersion,
            type: versionTypeForLaunch,
            custom: versionId,
          },
    memory: {
      max: effectiveMaxMB + "M",
      min: effectiveMinMB + "M",
    },
    javaPath: javaPathForLaunch,
    authorization: account,
    ...(customArgs ? { customArgs } : {}),
    overrides: {
      detached: true,
      ...(installDir !== gameDir
        ? { gameDirectory: gameDir, cwd: gameDir }
        : {}),
    },
  };

  attachProgressListeners(onProgress);
  lastDebugMessage = "";

  if (isCancelRequested()) {
    throw new Error("Download stopped as requested.");
  }

  // console.log(
  //   `🚀 Đang khởi động game (${profile.name} — ${profile.loader}) tại: ${gameDir}`,
  // );

  const gameProcess = await launcher.launch(opts);

  if (!gameProcess) {
    throw new Error(
      lastDebugMessage
        ? `Unable to launch the game: ${lastDebugMessage}`
        : "Unable to launch the game. Please ensure you have installed the Java (JDK) version compatible with this Minecraft version, and check the console log for details.",
    );
  }

  onProgress({ phase: "launched", percent: 100, label: LAUNCHER_LABEL[6] });
}

module.exports = {
  launchGame,
  getInstalledJavaMajorVersion,
  estimateRequiredJavaMajor,
};
