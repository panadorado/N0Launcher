const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { app } = require("electron");

const LOADER_LABELS = {
  vanilla: "Vanilla",
  forge: "Forge",
  neoforge: "NeoForge",
  fabric: "Fabric",
};

function slug(str) {
  return (
    String(str)
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "") // bỏ dấu tiếng Việt
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/(^-|-$)/g, "") || "cau-hinh"
  );
}

/**
 * Tạo object profile hoàn chỉnh (chưa lưu vào config).
 */
function createProfileObject({
  name,
  loader,
  gameVersion,
  loaderVersion,
  versionType,
}) {
  const id = crypto.randomUUID
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const isVanilla = loader === "vanilla";

  return {
    id,
    name: name || `${LOADER_LABELS[loader] || loader} ${gameVersion}`,
    loader, // 'vanilla' | 'forge' | 'neoforge' | 'fabric'
    gameVersion, // ví dụ '1.21.3'
    loaderVersion: isVanilla ? null : loaderVersion, // build/loader version, null cho vanilla
    // 'release' | 'snapshot' | 'modified' — dùng để lọc theo checkbox trên UI.
    // Bất kỳ loader nào khác vanilla đều được coi là "Đã sửa đổi".
    versionType: isVanilla ? versionType || "release" : "modified",
    // Thư mục game riêng, TƯƠNG ĐỐI so với config.root:
    //   instances/vanilla/<gameVersion>         (saves, options... của vanilla;
    //                                            versions/libraries/assets vẫn
    //                                            dùng chung ở config.root)
    //   mods/<loader>/<gameVersion>-<loader>    (mod loader)
    dirName: isVanilla
      ? path.join(
          "instances",
          "vanilla",
          String(gameVersion).replace(/[^\w.-]/g, "_"),
        )
      : path.join(
          "mods",
          loader,
          `${gameVersion}-${slug(loaderVersion || "latest")}`,
        ),
    installedVersionId: null, // versionId thật sự dùng để launch (do @xmcl/installer trả về) sau khi cài xong
    icon: isVanilla ? "vanilla" : loader,
    createdAt: Date.now(),
    lastPlayedAt: null,
  };
}

function listProfiles(config) {
  return Array.isArray(config.profiles) ? config.profiles : [];
}

function findProfile(config, profileId) {
  return listProfiles(config).find((p) => p.id === profileId) || null;
}

function addProfile(config, profileInput) {
  const profile = createProfileObject(profileInput);
  config.profiles = [...listProfiles(config), profile];
  return profile;
}

async function removeDirMod(rootDir, dirName = null) {
  if (!dirName) return;

  const targetPath = path.join(rootDir, dirName);

  try {
    const stat = await fs.promises.lstat(targetPath);
    if (stat.isDirectory()) {
      await fs.promises.rm(targetPath, { recursive: true, force: true });
      console.log(`Đã xóa thư mục mod: ${targetPath}`);
    }
  } catch (e) {
    if (e.code !== "ENOENT") {
      console.error(`Lỗi khi xóa thư mục mod ${targetPath}:`, e.message);
    }
    // ENOENT: thư mục vốn không tồn tại, coi như đã "xong"
  }
}

async function removeProfile(config, profileId) {
  const allProfiles = listProfiles(config);
  const target = allProfiles.find((p) => p.id === profileId);
  if (!target) return; // profile không tồn tại, không có gì để xoá

  config.profiles = allProfiles.filter((p) => p.id !== profileId);
  if (config.lastProfileId === profileId) config.lastProfileId = null;

  // dirName có thể dùng chung giữa nhiều profile (cùng loader + version),
  // nên chỉ xoá thư mục khi không còn profile nào khác trỏ tới nó.
  // Thư mục vanilla chứa world của người chơi: không tự xoá theo cấu hình.
  if (target.dirName && target.loader !== "vanilla") {
    const stillInUse = config.profiles.some(
      (p) => p.dirName === target.dirName,
    );
    if (!stillInUse) {
      await removeDirMod(config.root, target.dirName);
    } else {
      console.log(
        `Bỏ qua xoá "${target.dirName}" — vẫn còn profile khác dùng chung.`,
      );
    }
  }
}

/**
 * Trả về đường dẫn thư mục game (tuyệt đối) sẽ dùng để launch cho 1 profile.
 * - Profile có dirName: config.root/<dirName>, tách biệt theo phiên bản.
 * - Vanilla tạo từ trước (dirName null): giữ config.root để không "mất" world.
 */
function getProfileGameDir(config, profile) {
  // Fallback này chỉ chạy nếu config.root bị thiếu — về lý thuyết không xảy
  // ra vì loadConfig() luôn merge defaultConfig trước, nhưng vẫn giữ nhất
  // quán với default (%APPDATA%/.minecraft) để khớp quy ước của các launcher
  // khác, thay vì rơi về "userData/minecraft" (không dấu chấm) như trước.
  const root = path.resolve(
    config.root || path.join(app.getPath("userData"), "../.minecraft"),
  );
  if (!profile || !profile.dirName) return root;
  return path.join(root, profile.dirName);
}

function ensureProfileDir(config, profile) {
  const dir = getProfileGameDir(config, profile);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

module.exports = {
  LOADER_LABELS,
  createProfileObject,
  listProfiles,
  findProfile,
  addProfile,
  removeProfile,
  getProfileGameDir,
  ensureProfileDir,
};
