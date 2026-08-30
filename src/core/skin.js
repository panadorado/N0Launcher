const fs = require("fs");
const path = require("path");
const { dialog } = require("electron");
const { t, currentLocale } = require("../i18n");

const apiMoJang = require("../services/apiMoJang");
const apiElyBy = require("../services/apiElyBy");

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

// Lấy thông tin skin hiện tại của tài khoản đang đăng nhập. Trả về cấu trúc
// thống nhất bất kể loại tài khoản (msa/elyby/offline) để renderer không
// phải tự rẽ nhánh theo provider.
async function getSkinInfo(account) {
  if (!account) throw new Error(MSG_LABEL[0]);

  const type = account.meta?.type;
  if (type === "msa") {
    const res = await apiMoJang.MoJangSkinCape(account.access_token);
    let data;

    try {
      data = await res.json();
    } catch (e) {
      if (e?.status === 401) throw new Error(MSG_LABEL[1]);

      throw new Error(MSG_LABEL[2]);
    }
    const checkSkin = (data.skins || []).find((s) => s.state === "ACTIVE");
    const activeSkin = checkSkin || data.skins?.[0] || null;
    const activeCape = checkSkin || null;
    return {
      provider: "msa",
      editable: true,
      skinUrl: activeSkin?.url || null,
      variant: (activeSkin?.variant || "CLASSIC").toLowerCase(),
      capeUrl: activeCape?.url || null,
    };
  }

  if (type === "elyby") {
    let data = null;
    try {
      const res = await apiElyBy.ElyBySkinCape(account.name);
      data = await res.json();
    } catch (e) {}
    const textures = data ? decodeTexturesProperty(data) : null;
    return {
      provider: "elyby",
      editable: false,
      editUrl: "https://ely.by/skins",
      skinUrl: textures?.SKIN?.url || null,
      variant: textures?.SKIN?.metadata?.model === "slim" ? "slim" : "classic",
      capeUrl: textures?.CAPE?.url || null,
    };
  }

  return {
    provider: "offline",
    editable: false,
    skinUrl: null,
    variant: defaultVariantForUuid(account.uuid),
    capeUrl: null,
  };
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

module.exports = { getSkinInfo, selectAndUploadSkin };
