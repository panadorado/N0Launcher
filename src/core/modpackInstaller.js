const fs = require("fs");
const path = require("path");
const os = require("os");
const crypto = require("crypto");
const extractZip = require("extract-zip");
const { request } = require("undici");
const { addProfile, getProfileGameDir } = require("./profiles");

// Map key trong dependencies (chuẩn Modrinth) sang loader nội bộ của launcher.
// Quilt CHƯA được launcher hỗ trợ (core/profiles.js không có loader "quilt")
// nên chặn sớm, báo lỗi rõ ràng thay vì tạo ra 1 profile launch sẽ vỡ.
function detectLoader(dependencies = {}) {
  if (dependencies["neoforge"])
    return { loader: "neoforge", loaderVersion: dependencies["neoforge"] };
  if (dependencies["forge"])
    return { loader: "forge", loaderVersion: dependencies["forge"] };
  if (dependencies["fabric-loader"])
    return { loader: "fabric", loaderVersion: dependencies["fabric-loader"] };
  if (dependencies["quilt-loader"])
    throw new Error(
      "Modpack này dùng Quilt — launcher hiện chưa hỗ trợ loader Quilt.",
    );
  return { loader: "vanilla", loaderVersion: null };
}

async function downloadFile(url, destPath) {
  await fs.promises.mkdir(path.dirname(destPath), { recursive: true });
  const { body, statusCode } = await request(url);
  if (statusCode !== 200) throw new Error(`HTTP ${statusCode}: ${url}`);
  const fileStream = fs.createWriteStream(destPath);
  await new Promise((resolve, reject) => {
    body.pipe(fileStream);
    body.on("error", reject);
    fileStream.on("finish", resolve);
    fileStream.on("error", reject);
  });
}

// Giới hạn số tải song song — cùng lý do với "Concurrency limit on asset
// downloads" đã áp dụng cho @xmcl/installer: tránh mở hàng trăm connection
// cùng lúc gây timeout hàng loạt.
async function downloadWithConcurrency(items, worker, concurrency = 8) {
  const queue = [...items];
  const errors = [];
  async function runner() {
    while (queue.length) {
      const item = queue.shift();
      try {
        await worker(item);
      } catch (e) {
        errors.push({ item, error: e });
      }
    }
  }
  await Promise.all(
    Array.from({ length: Math.min(concurrency, items.length) }, runner),
  );
  return errors;
}

async function copyDirRecursive(src, dest) {
  const exists = await fs.promises
    .access(src)
    .then(() => true)
    .catch(() => false);
  if (!exists) return;
  await fs.promises.cp(src, dest, { recursive: true, force: true });
}

/**
 * Cài đặt 1 file .mrpack: tạo profile mới + tải mod trong manifest + copy
 * overrides. Trả về { profileId, profileName }.
 *
 * @param {object} opts
 * @param {string} opts.mrpackPath - đường dẫn file .mrpack đã tải về
 * @param {object} opts.config - config đã load (sẽ bị mutate + cần saveConfig sau khi hàm này return)
 * @param {(stage: object) => void} opts.onProgress - callback báo tiến độ
 */
async function installMrpack({ mrpackPath, config, onProgress }) {
  const report = (stage) => onProgress && onProgress(stage);

  const tempDir = path.join(
    os.tmpdir(),
    `n0-mrpack-${crypto.randomUUID ? crypto.randomUUID() : Date.now()}`,
  );

  report({ phase: "extracting", label: "Đang giải nén modpack..." });
  await extractZip(mrpackPath, { dir: tempDir });

  const manifestPath = path.join(tempDir, "modrinth.index.json");
  const manifestRaw = await fs.promises.readFile(manifestPath, "utf-8");
  const manifest = JSON.parse(manifestRaw);

  const gameVersion = manifest.dependencies?.minecraft;
  if (!gameVersion)
    throw new Error(
      "Manifest thiếu phiên bản Minecraft (dependencies.minecraft).",
    );

  const { loader, loaderVersion } = detectLoader(manifest.dependencies);

  // Tạo profile mới — dùng chung addProfile() với luồng "Cấu hình mới" thủ
  // công, đảm bảo profile modpack có cùng cấu trúc dirName/isolation với
  // các profile Forge/Fabric/NeoForge tạo tay.
  const profile = addProfile(config, {
    name: manifest.name || `Modpack ${gameVersion}`,
    loader,
    gameVersion,
    loaderVersion,
    versionType: loader === "vanilla" ? "release" : "modified",
  });

  const gameDir = getProfileGameDir(config, profile);
  await fs.promises.mkdir(gameDir, { recursive: true });

  // Lọc file dành cho client — bỏ file chỉ dùng cho server (env.client === "unsupported")
  const files = (manifest.files || []).filter(
    (f) => f.env?.client !== "unsupported",
  );

  let downloaded = 0;
  const total = files.length;

  const errors = await downloadWithConcurrency(
    files,
    async (file) => {
      const destPath = path.join(gameDir, file.path);
      const url = file.downloads?.[0];
      if (!url) throw new Error(`File "${file.path}" không có URL tải`);
      await downloadFile(url, destPath);
      downloaded++;
      report({
        phase: "downloading",
        label: `Đang tải mod modpack (${downloaded}/${total})`,
        percent: total ? Math.round((downloaded / total) * 100) : 0,
        current: file.path,
      });
    },
    8,
  );

  if (errors.length) {
    console.error(
      "[installMrpack] Một số file tải thất bại:",
      errors.map((e) => `${e.item.path}: ${e.error.message}`),
    );
  }

  report({
    phase: "overrides",
    label: "Đang áp dụng cấu hình đi kèm (overrides)...",
  });
  await copyDirRecursive(path.join(tempDir, "overrides"), gameDir);
  await copyDirRecursive(path.join(tempDir, "client-overrides"), gameDir);

  // Dọn thư mục giải nén tạm — không cần giữ lại.
  await fs.promises
    .rm(tempDir, { recursive: true, force: true })
    .catch(() => {});

  report({ phase: "done", label: "Hoàn tất cài đặt modpack", percent: 100 });

  return {
    profileId: profile.id,
    profileName: profile.name,
    failedFiles: errors.length,
  };
}

module.exports = { installMrpack };
