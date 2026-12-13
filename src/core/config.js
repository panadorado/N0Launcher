const fs = require("fs");
const path = require("path");
const { app } = require("electron");
const profiles = require("./profiles");
const { getDefaultDataDir } = require("./dataLayout");

const userDataDir = app.getPath("userData");
const configPath = path.join(
  userDataDir,
  "../.minecraft",
  "launcher_config.json",
);

const defaultConfig = {
  root: getDefaultDataDir() || path.join(userDataDir, "../.minecraft"),
  version: "26.2", // giữ lại để tương thích ngược, không còn dùng trực tiếp để launch
  memory: { min: 2048, max: 6144 },
  lastAccount: null, // giữ lại để tương thích ngược — xem migrateAccounts()
  // TÍNH NĂNG MỚI: danh sách tài khoản đã từng đăng nhập (Microsoft/Offline/
  // Ely.by), cho phép chuyển đổi nhanh giữa nhiều tài khoản mà không cần
  // đăng nhập lại. Mỗi phần tử có cấu trúc giống account trả về từ
  // core/auth.js (access_token, uuid, name, meta.type...).
  accounts: [],
  // uuid của tài khoản đang được chọn làm "đang dùng" trong accounts ở trên.
  activeAccountId: null,
  javaPath: null,
  profiles: [],
  lastProfileId: null,
  autoRecommendRam: false,
  customVersions: [],
  network: {
    useMirror: true,
    proxy: "",
  },
  updateCheck: {
    checkOnStartup: true,
    // Ghi lại phiên bản người dùng đã bấm "Để sau" để không hiện lại thông
    // báo cho ĐÚNG bản đó ở lần mở kế tiếp — nhưng vẫn cho kiểm tra lại thủ
    // công bất cứ lúc nào (nút "Kiểm tra cập nhật" trong Cài đặt bỏ qua cờ này).
    dismissedVersion: null,
  },
  locale: "vi",
  launch: "noneOption",
};

function migrateLegacyVersion(config) {
  if ((!config.profiles || config.profiles.length === 0) && config.version) {
    const { createProfileObject } = profiles;
    const legacyProfile = createProfileObject({
      name: "Phiên bản mới nhất",
      loader: "vanilla",
      gameVersion: config.version,
      loaderVersion: null,
      versionType: "release",
    });
    // Người dùng cũ đã có world trong config.root -> không chuyển thư mục.
    legacyProfile.dirName = null;
    config.profiles = [legacyProfile];
    config.lastProfileId = legacyProfile.id;
  }
  return config;
}

// Config cũ chỉ lưu 1 tài khoản duy nhất (config.lastAccount). Nếu người
// dùng nâng cấp từ bản cũ lên bản có multi-account mà chưa từng có mảng
// `accounts`, tự động đưa lastAccount vào làm phần tử đầu tiên + đánh dấu
// đang active, để không bị "mất" tài khoản đã đăng nhập trước đó.
function migrateAccounts(config) {
  if (
    (!config.accounts || config.accounts.length === 0) &&
    config.lastAccount?.uuid
  ) {
    config.accounts = [config.lastAccount];
    config.activeAccountId = config.lastAccount.uuid;
  }
  if (!Array.isArray(config.accounts)) config.accounts = [];
  return config;
}

function loadConfig() {
  try {
    if (fs.existsSync(configPath)) {
      const data = fs.readFileSync(configPath, "utf8");
      const merged = { ...defaultConfig, ...JSON.parse(data) };
      return migrateAccounts(migrateLegacyVersion(merged));
    }
  } catch (e) {
    console.error("Error reading configuration:", e);
  }
  return migrateAccounts(migrateLegacyVersion({ ...defaultConfig }));
}

function saveConfig(config) {
  try {
    const dir = path.dirname(configPath);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });

    // Ghi ra file tạm rồi đổi tên: app bị tắt giữa chừng cũng không làm hỏng
    // file cấu hình (tự lưu khiến việc ghi diễn ra thường xuyên hơn).
    const data = JSON.stringify(config, null, 2);
    const tmpPath = `${configPath}.tmp`;
    fs.writeFileSync(tmpPath, data);
    try {
      fs.renameSync(tmpPath, configPath);
    } catch (e) {
      // Windows: phần mềm diệt virus có thể đang giữ file -> ghi trực tiếp.
      fs.writeFileSync(configPath, data);
      fs.rmSync(tmpPath, { force: true });
    }
    return true;
  } catch (e) {
    console.error("Error saving configuration:", e);
    return false;
  }
}

module.exports = { loadConfig, saveConfig, configPath };
