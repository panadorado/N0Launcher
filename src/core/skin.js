const { app } = require("electron");
const fs = require("fs");
const path = require("path");
const { dialog } = require("electron");
const { t, currentLocale } = require("../i18n");
const logger = require("../utils/logger");

const apiMoJang = require("../services/apiMoJang");
const apiElyBy = require("../services/apiElyBy");

const userDataDir = app.getPath("userData");
const configPath = path.join(
  userDataDir,
  "../.minecraft",
  "launcher_skins.json",
);

const MSG_LABEL = [
  t("auth.loginRequire", currentLocale()),
  t("auth.masLoginSessionExpired", currentLocale()),
  t("auth.errorGetSkin", currentLocale()),
  "Only Microsoft accounts can change skins directly within the launcher.",
  "The file is not a valid PNG image.",
  "Failed to upload skin.",
];

// Giải mã property "textures" chuẩn Yggdrasil (base64 JSON) — Ely.by (và các
// server authlib-injector nói chung) vẫn trả profile theo định dạng cũ này,
// khác hẳn API mới của Mojang (api.minecraftservices.com) dùng JSON phẳng.
function decodeTexturesProperty(profileJson) {
  const prop = profileJson?.properties?.find((p) => p.name === "textures");
  if (!prop?.value) return null;
  try {
    const decoded = JSON.parse(
      Buffer.from(prop.value, "base64").toString("utf8"),
    );
    return decoded?.textures || null;
  } catch (e) {
    return null;
  }
}

// Minecraft chọn skin mặc định Steve/Alex dựa theo UUID của tài khoản (áp
// dụng cho tài khoản Offline — không có skin thật trên máy chủ nào). Công
// thức chính thức của Mojang: lấy 8 byte thấp (least-significant) của UUID
// dạng số nguyên, mod 2 — lẻ thì Alex (slim), chẵn thì Steve (classic).
function defaultVariantForUuid(uuid) {
  try {
    const hex = String(uuid).replace(/-/g, "");
    const lsb = BigInt("0x" + hex.slice(16, 32));
    return lsb % 2n !== 0n ? "slim" : "classic";
  } catch (e) {
    return "classic";
  }
}

// ─── Store skin theo từng tài khoản (launcher_skins.json) ─────────────────
// File này lưu MỘT OBJECT DUY NHẤT được keyed theo uuid tài khoản:
//   { "<uuid>": { provider, editable, skinUrl, variant, capeUrl, updatedAt } }
// Trước đây mỗi lần gọi jsonData() sẽ GHI ĐÈ TOÀN BỘ file bằng đúng 1 record
// phẳng (không có uuid) — nghĩa là xem/lấy skin của tài khoản B sẽ xoá mất
// dữ liệu vừa lưu của tài khoản A. Toàn bộ phần dưới đây thay bằng đọc/ghi
// merge theo uuid để nhiều tài khoản cùng tồn tại trong 1 file.
function readSkinsStore() {
  try {
    if (!fs.existsSync(configPath)) return {};
    const raw = fs.readFileSync(configPath, "utf8");
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? parsed
      : {};
  } catch (e) {
    logger("DEBUG", `Error reading launcher_skins.json: ${e.message}`);
    return {};
  }
}

function writeSkinsStore(store) {
  try {
    const dir = path.dirname(configPath);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(configPath, JSON.stringify(store, null, 2));
  } catch (e) {
    logger("DEBUG", `Error saving launcher_skins.json: ${e.message}`);
  }
}

// Lưu/cập nhật thông tin skin của ĐÚNG 1 tài khoản (theo uuid) — merge vào
// store chung, không đụng tới các tài khoản khác đã lưu trước đó.
function saveSkinData(uuid, data) {
  if (!uuid) return data;
  const store = readSkinsStore();
  store[uuid] = { ...data, updatedAt: Date.now() };
  writeSkinsStore(store);
  return data;
}

// Đọc thông tin skin đã cache theo uuid mà KHÔNG gọi API mạng — dùng làm
// fallback khi fetch trực tiếp thất bại (mất mạng, API lỗi tạm thời...),
// hoặc để hiển thị avatar thật cho các tài khoản KHÔNG phải đang active
// (ví dụ trong dropdown chuyển tài khoản) mà không cần fetch lại mỗi lần.
function getCachedSkinInfo(uuid) {
  if (!uuid) return null;
  const store = readSkinsStore();
  return store[uuid] || null;
}

// data — trả về OBJECT thật (KHÔNG stringify) vì kết quả này được renderer
// dùng trực tiếp qua IPC (skinData.skinUrl, skinData.variant...). Trước đây
// hàm này trả về `JSON.stringify(data)` (một chuỗi), khiến mọi chỗ đọc
// skinData?.xxx ở renderer đều ra `undefined` — đây là nguyên nhân chính
// khiến trang Account không hiển thị được skin.
function jsonData(uuid, provider, editable, skinUrl, variant, capeUrl) {
  const data = { uuid, provider, editable, skinUrl, variant, capeUrl };
  saveSkinData(uuid, data);
  return data;
}

// Lấy thông tin skin hiện tại của tài khoản đang đăng nhập. Trả về cấu trúc
// thống nhất bất kể loại tài khoản (msa/elyby/offline) để renderer không
// phải tự rẽ nhánh theo provider. Nếu fetch trực tiếp thất bại (mất mạng,
// API lỗi tạm thời) sẽ tự động dùng lại bản cache gần nhất đã lưu trong
// launcher_skins.json cho đúng uuid đó, thay vì để trang Account trắng trơn.
async function getSkinInfo(account) {
  if (!account) throw new Error(MSG_LABEL[0]);

  const type = account.meta?.type;
  if (type === "msa") {
    let data;
    try {
      const res = await apiMoJang.MoJangSkinCape(account.access_token);
      try {
        data = await res.json();
      } catch (e) {
        if (e?.status === 401) throw new Error(MSG_LABEL[1]);
        throw new Error(MSG_LABEL[2]);
      }
    } catch (e) {
      // Session hết hạn thật sự -> báo lỗi ngay, không che bằng cache cũ
      // (người dùng cần biết để đăng nhập lại).
      if (e?.message !== MSG_LABEL[1]) {
        const cached = getCachedSkinInfo(account.uuid);
        if (cached) return cached;
      }
      throw e;
    }

    const checkSkin = (data.skins || []).find((s) => s.state === "ACTIVE");
    const activeSkin = checkSkin || data.skins?.[0] || null;
    const activeCape = checkSkin || null;
    return jsonData(
      account.uuid,
      "msa",
      true,
      activeSkin?.url || null,
      activeSkin?.variant || null,
      activeCape?.url || null,
    );
  }

  if (type === "elyby") {
    let data = null;
    let fetchFailed = false;
    try {
      const res = await apiElyBy.ElyBySkinCape(account.name);
      data = await res.json();
    } catch (e) {
      fetchFailed = true;
    }

    if (fetchFailed) {
      const cached = getCachedSkinInfo(account.uuid);
      if (cached) return cached;
    }

    const textures = data ? decodeTexturesProperty(data) : null;
    return jsonData(
      account.uuid,
      "elyby",
      false,
      textures?.SKIN?.url || null,
      textures?.SKIN?.metadata?.model === "slim" ? "slim" : "classic",
      textures?.CAPE?.url || null,
    );
  }

  return jsonData(
    account.uuid,
    "offline",
    false,
    null,
    defaultVariantForUuid(account.uuid),
    null,
  );
}

// Đọc nhanh width/height từ header PNG (8 byte signature + chunk IHDR) —
// đủ để kiểm tra kích thước hợp lệ trước khi upload mà không cần thêm thư
// viện xử lý ảnh (sharp/jimp) chỉ để lấy 2 con số này.
function readPngDimensions(buffer) {
  if (buffer.length < 24) return null;
  const isPng =
    buffer.readUInt32BE(0) === 0x89504e47 &&
    buffer.readUInt32BE(4) === 0x0d0a1a0a;
  if (!isPng) return null;
  return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
}

// Mở dialog chọn file PNG rồi upload làm skin mới cho tài khoản Microsoft.
// Trả về null nếu người dùng bấm Huỷ ở dialog (để renderer phân biệt với
// lỗi thật sự), hoặc thông tin skin mới nhất sau khi upload thành công.
async function selectAndUploadSkin(account, variant) {
  if (!account) throw new Error(MSG_LABEL[0]);
  if (account.meta?.type !== "msa") {
    throw new Error(MSG_LABEL[3]);
  }

  const result = await dialog.showOpenDialog({
    title: "Choose skin (PNG, 64x64 or 64x32)",
    filters: [{ name: "Type PNG", extensions: ["png"] }],
    properties: ["openFile"],
  });
  if (result.canceled || !result.filePaths.length) return null;

  const filePath = result.filePaths[0];
  const buffer = fs.readFileSync(filePath);

  const dims = readPngDimensions(buffer);
  if (!dims) throw new Error(MSG_LABEL[4]);
  const { width, height } = dims;
  if (!((width === 64 && height === 64) || (width === 64 && height === 32))) {
    const msg = `Invalid image dimensions (${dims.width}x${dims.height}) — Minecraft skins must be 64x64 (new) or 64x32 (old) PNGs.`;
    throw new Error(msg);
  }

  const form = new FormData();
  form.append("variant", variant === "slim" ? "slim" : "classic");
  form.append(
    "file",
    new Blob([buffer], { type: "image/png" }),
    path.basename(filePath),
  );

  try {
    await apiMoJang.MoJangSkinCapeUpload(account.access_token, form);
  } catch (e) {
    if (e?.status === 401) throw new Error(MSG_LABEL[1]);

    let message = `${MSG_LABEL[5]} (HTTP ${e?.status ?? "???"}).`;
    try {
      const err = await e?.response?.json();
      if (err?.errorMessage || err?.error)
        message = err.errorMessage || err.error;
    } catch (e) {}
    throw new Error(message);
  }

  return getSkinInfo(account);
}

module.exports = { getSkinInfo, selectAndUploadSkin, getCachedSkinInfo };
