const fs = require("fs");
const path = require("path");
const { app } = require("electron");
const {
  readForgeMod,
  readFabricMod,
  readQuiltMod,
} = require("@xmcl/mod-parser");
const { readPackMetaAndIcon } = require("@xmcl/resourcepack");
const { loadConfig } = require("./config");
const { findProfile, getProfileGameDir } = require("./profiles");

// ====================== Cache metadata mod / resource pack ======================
// Parse 1 file .jar (đọc zip, tìm mods.toml/fabric.mod.json...) hay 1 file
// resource pack .zip (giải nén pack.mcmeta + pack.png) không hề rẻ — với
// modpack vài trăm mod, mỗi lần vào trang "Mods & Resource Packs" sẽ mất
// vài giây đến chục giây vì phải re-parse lại TOÀN BỘ, kể cả khi không có
// gì thay đổi. Cache theo (size, mtimeMs) của file: chỉ file mới thêm/bị
// sửa mới cần parse lại, các file cũ dùng thẳng kết quả đã cache.
//
// 2 lớp cache:
// - In-memory (Map) — sống trong suốt phiên chạy launcher, tra cứu tức thì.
// - Trên đĩa (JSON trong userData) — sống qua cả việc tắt/mở lại launcher,
//   tránh phải parse lại từ đầu mỗi lần khởi động app.
const CACHE_FILE = path.join(
  app.getPath("userData"),
  "mods-metadata-cache.json",
);

let modMetaCache = null; // Map<fullPathKhôngKèmDisabled, { size, mtimeMs, meta }>
let packMetaCache = null; // Map<fullPath, { size, mtimeMs, data }>

function loadCacheFromDisk() {
  try {
    const raw = fs.readFileSync(CACHE_FILE, "utf8");
    const parsed = JSON.parse(raw);
    return {
      mods: new Map(Object.entries(parsed.mods || {})),
      packs: new Map(Object.entries(parsed.packs || {})),
    };
  } catch (e) {
    // Chưa có cache hoặc file hỏng — bắt đầu lại từ cache rỗng, không phải lỗi nghiêm trọng.
    return { mods: new Map(), packs: new Map() };
  }
}

function ensureCachesLoaded() {
  if (modMetaCache && packMetaCache) return;
  const { mods, packs } = loadCacheFromDisk();
  modMetaCache = mods;
  packMetaCache = packs;
}

// Ghi cache xuống đĩa không đồng bộ (không chặn việc trả kết quả về UI).
// Lỗi ghi cache chỉ log lại, không ảnh hưởng chức năng chính.
function persistCaches() {
  const data = {
    mods: Object.fromEntries(modMetaCache),
    packs: Object.fromEntries(packMetaCache),
  };
  fs.writeFile(CACHE_FILE, JSON.stringify(data), (err) => {
    if (err)
      console.error("[mods] Không ghi được cache metadata:", err.message);
  });
}

function getProfileOrThrow(config, profileId) {
  const profile = findProfile(config, profileId);
  if (!profile) throw new Error("Không tìm thấy cấu hình (profile) này.");
  return profile;
}

function modsDir(config, profile) {
  return path.join(getProfileGameDir(config, profile), "mods");
}

function resourcePacksDir(config, profile) {
  return path.join(getProfileGameDir(config, profile), "resourcepacks");
}

// `file` đến từ renderer (IPC) — chặn path traversal (vd "../../a.exe") trước
// khi rename/xoá, để 1 lời gọi IPC sai lệch hoặc bị lợi dụng không thể động
// tới file ngoài thư mục mods/.
function resolveInsideDir(dir, file) {
  const dirResolved = path.resolve(dir);
  const target = path.resolve(dir, file);
  if (target !== dirResolved && !target.startsWith(dirResolved + path.sep)) {
    throw new Error("Tên file không hợp lệ.");
  }
  return target;
}

async function readModMetadata(fullPath, loader) {
  const attempts =
    loader === "fabric"
      ? [readFabricMod, readQuiltMod]
      : loader === "forge" || loader === "neoforge"
        ? [readForgeMod, readFabricMod]
        : [readForgeMod, readFabricMod, readQuiltMod];

  for (const reader of attempts) {
    try {
      const meta = await reader(fullPath);
      const first = Array.isArray(meta) ? meta[0] : meta;
      if (!first) continue;
      return {
        modid: first.modid || first.id || null,
        name: first.name || first.modid || first.id || null,
        version: first.version || null,
        description:
          typeof first.description === "string" ? first.description : null,
      };
    } catch (e) {
      // thử reader tiếp theo
    }
  }
  return null;
}

// Liệt kê toàn bộ mod trong thư mục mods/ của 1 profile. File `.jar.disabled`
// (quy ước phổ biến của các launcher khác) được coi là mod đã tắt.
async function listMods(profileId) {
  const config = loadConfig();
  const profile = getProfileOrThrow(config, profileId);
  if (profile.loader === "vanilla") return [];

  const dir = modsDir(config, profile);
  if (!fs.existsSync(dir)) return [];

  ensureCachesLoaded();
  let cacheChanged = false;

  const files = fs
    .readdirSync(dir)
    .filter((f) => /\.jar(\.disabled)?$/i.test(f));
  const results = await Promise.all(
    files.map(async (file) => {
      const enabled = !/\.disabled$/i.test(file);
      const baseName = file.replace(/\.disabled$/i, "");
      const full = path.join(dir, file);

      let stat;
      try {
        stat = fs.statSync(full);
      } catch (e) {
        stat = null;
      }
      const size = stat ? stat.size : 0;

      // Cache khoá theo đường dẫn KHÔNG kèm ".disabled" — để bật/tắt mod
      // (chỉ đổi tên file, nội dung .jar không đổi) không làm mất cache.
      const cacheKey = path.join(dir, baseName);
      const cached = modMetaCache.get(cacheKey);
      let meta;

      if (
        cached &&
        stat &&
        cached.size === size &&
        cached.mtimeMs === stat.mtimeMs
      ) {
        meta = cached.meta;
      } else {
        try {
          meta = await readModMetadata(full, profile.loader);
        } catch (e) {
          meta = null;
        }
        if (stat) {
          modMetaCache.set(cacheKey, { size, mtimeMs: stat.mtimeMs, meta });
          cacheChanged = true;
        }
      }

      return {
        file,
        enabled,
        name: (meta && meta.name) || baseName.replace(/\.jar$/i, ""),
        modid: meta && meta.modid,
        version: meta && meta.version,
        description: meta && meta.description,
        size,
        unrecognized: !meta,
      };
    }),
  );

  // Dọn cache: bỏ entry của mod đã bị xoá khỏi thư mục, tránh cache phình
  // to vô hạn theo thời gian nếu người dùng thêm/xoá mod liên tục.
  const validKeys = new Set(
    files.map((f) => path.join(dir, f.replace(/\.disabled$/i, ""))),
  );
  for (const key of modMetaCache.keys()) {
    if (path.dirname(key) === dir && !validKeys.has(key)) {
      modMetaCache.delete(key);
      cacheChanged = true;
    }
  }

  if (cacheChanged) persistCaches();

  return results.sort((a, b) => a.name.localeCompare(b.name, "vi"));
}

// Bật/tắt 1 mod bằng cách đổi đuôi file — không xoá, để có thể bật lại.
function setModEnabled(profileId, file, enabled) {
  const config = loadConfig();
  const profile = getProfileOrThrow(config, profileId);
  const dir = modsDir(config, profile);

  const baseName = file.replace(/\.disabled$/i, "");
  const from = resolveInsideDir(dir, file);
  const to = resolveInsideDir(dir, enabled ? baseName : `${baseName}.disabled`);

  if (path.resolve(from) === path.resolve(to)) {
    return { file: path.basename(to), enabled };
  }
  if (!fs.existsSync(from)) throw new Error(`Không tìm thấy file mod: ${file}`);
  if (fs.existsSync(to))
    throw new Error(`Đã tồn tại file trùng tên: ${path.basename(to)}`);

  fs.renameSync(from, to);
  return { file: path.basename(to), enabled };
}

// Xoá hẳn 1 mod khỏi thư mục mods/.
function deleteMod(profileId, file) {
  const config = loadConfig();
  const profile = getProfileOrThrow(config, profileId);
  const dir = modsDir(config, profile);
  const full = resolveInsideDir(dir, file);
  if (!fs.existsSync(full)) throw new Error(`Không tìm thấy file mod: ${file}`);
  fs.rmSync(full);
}

// Liệt kê resource pack (.zip) trong thư mục resourcepacks/ của 1 profile,
// kèm icon (pack.png, trả về dạng data URL để hiển thị trực tiếp trong UI)
// và mô tả từ pack.mcmeta.
async function listResourcePacks(profileId) {
  const config = loadConfig();
  const profile = getProfileOrThrow(config, profileId);
  const dir = resourcePacksDir(config, profile);
  if (!fs.existsSync(dir)) return [];

  ensureCachesLoaded();
  let cacheChanged = false;

  const files = fs.readdirSync(dir).filter((f) => /\.zip$/i.test(f));
  const results = await Promise.all(
    files.map(async (file) => {
      const full = path.join(dir, file);

      let stat;
      try {
        stat = fs.statSync(full);
      } catch (e) {
        stat = null;
      }

      const cached = packMetaCache.get(full);
      if (
        cached &&
        stat &&
        cached.size === stat.size &&
        cached.mtimeMs === stat.mtimeMs
      ) {
        return cached.data;
      }

      let data;
      try {
        const { metadata, icon } = await readPackMetaAndIcon(full);
        const description =
          typeof metadata?.description === "string"
            ? metadata.description
            : metadata?.description
              ? JSON.stringify(metadata.description)
              : "";
        data = {
          file,
          description,
          packFormat: metadata?.pack_format ?? null,
          icon: icon
            ? `data:image/png;base64,${Buffer.from(icon).toString("base64")}`
            : null,
        };
      } catch (e) {
        data = {
          file,
          description: "",
          packFormat: null,
          icon: null,
          unrecognized: true,
        };
      }

      if (stat) {
        packMetaCache.set(full, {
          size: stat.size,
          mtimeMs: stat.mtimeMs,
          data,
        });
        cacheChanged = true;
      }
      return data;
    }),
  );

  const validKeys = new Set(files.map((f) => path.join(dir, f)));
  for (const key of packMetaCache.keys()) {
    if (path.dirname(key) === dir && !validKeys.has(key)) {
      packMetaCache.delete(key);
      cacheChanged = true;
    }
  }

  if (cacheChanged) persistCaches();

  return results.sort((a, b) => a.file.localeCompare(b.file, "vi"));
}

module.exports = {
  listMods,
  setModEnabled,
  deleteMod,
  listResourcePacks,
};
