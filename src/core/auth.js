const { app } = require("electron");
const { Auth, lexicon } = require("msmc");
const { Authflow, Titles } = require("prismarine-auth");
const path = require("path");
const fs = require("fs");
const crypto = require("crypto");
const apiElyBy = require("../services/apiElyBy");
const { t, currentLocale } = require("../i18n");
const logger = require("../utils/logger");

const {
  saveSecret,
  loadSecret,
  deleteSecret,
} = require("../utils/secretStore");
const { createSecureCacheFactory } = require("../utils/secureCache");

const MSA_AUTHERROR = [
  t("auth.msaSessionExpired", currentLocale()), // msa session expire
  t("auth.msaLoginFailed", currentLocale()), // msa failed login
  t("auth.msaNoProfile", currentLocale()), // msa no profile
  t("auth.msaLoginCancel", currentLocale()),
];
const ELYBY_AUTHERROR = [
  t("auth.elybyNetworkError", currentLocale()), // elyby connect network error
  t("auth.elybySessionExpired", currentLocale()), // elyby session expire
  t("auth.elybyNoProfile", currentLocale()), // elyby no profile
  t("auth.elybyMissingCredentials", currentLocale()),
  t("auth.elybyInvalidCredentials", currentLocale()),
  t("auth.elybyNetworkError", currentLocale()),
  t("auth.elybyLoginFailed", currentLocale()),
];
const OFF_ACCERROR = [
  t("auth.offlineInvalidUsername", currentLocale()), // Invalid UserID
];

const MSA_CACHE_DIR = path.join(app.getPath("userData"), "msa-cache");
const MSA_CACHE_KEY = "n0launcher";

// Factory cache mã hoá cho prismarine-auth (Authflow) — tạo 1 lần, tái dùng
// cho mọi Authflow instance của luồng device code. Xem secureCache.js để
// biết vì sao (thay thế cache mặc định của prismarine-auth vốn ghi JSON
// plaintext chứa access_token/refresh_token/XSTS token xuống đĩa).
const msaSecureCacheFactory = createSecureCacheFactory(MSA_CACHE_DIR);

// Cache riêng cho token msmc (popup "select_account"), tách biệt với cache
// của prismarine-auth (device code flow) ở trên. msmc dùng cơ chế token
// khác (không theo MSA_CACHE_KEY cố định) nên phải lưu theo từng uuid tài
// khoản để hỗ trợ multi-account.
const MSMC_CACHE_DIR = path.join(MSA_CACHE_DIR, "msmc");

// Cache riêng cho token ely.by (elyby.com) — tách biệt với cache của prismarine-auth
const ELYBY_CACHE_DIR = path.join(app.getPath("userData"), "elyby-cache");

// Thời gian (ms) coi token là "còn tươi" — trong khoảng này refreshAccount()
// bỏ qua hoàn toàn, KHÔNG gọi bất kỳ request mạng nào để kiểm tra/làm mới.
// Đây là nguyên nhân chính khiến refresh "cảm giác chậm": trước đây mỗi lần
// refreshAccount() được gọi (mỗi lần launch, mỗi lần switch tài khoản...)
// đều chạy full chain mạng vô điều kiện, dù token vừa mới refresh xong.
// - msa: Minecraft Java access token (đi qua Xbox Live/XSTS) thường sống
//   ~24h, chọn mốc 20h để có biên an toàn trước khi hết hạn thật.
// - elyby: ely.by không công bố thời hạn access token cụ thể, chọn 6h làm
//   mốc an toàn (vẫn đủ để refresh lại đều đặn trong ngày).
const TOKEN_FRESH_MS = {
  msa: 20 * 60 * 60 * 1000,
  elyby: 6 * 60 * 60 * 1000,
};

function isTokenStillFresh(meta) {
  const ttl = TOKEN_FRESH_MS[meta?.type];
  if (!ttl || !meta?.refreshedAt) return false;
  return Date.now() - meta.refreshedAt < ttl;
}

function jsonData(token, uuid, name, type, provider) {
  // `provider` chỉ dùng cho type "msa" để phân biệt tài khoản đăng nhập qua
  // popup msmc ("msmc") hay device code prismarine-auth ("device") — quyết
  // định luồng refresh nào sẽ được dùng trong refreshAccount(). Tài khoản cũ
  // lưu trước khi có field này sẽ không có `provider` -> mặc định rơi vào
  // nhánh device-code như hành vi cũ (không breaking).
  const meta = provider ? { type, provider } : { type };
  // Đóng dấu thời điểm refresh cho các loại tài khoản có kiểm tra "còn tươi"
  // -> lần refreshAccount() kế tiếp trong vòng TOKEN_FRESH_MS sẽ bỏ qua
  // hoàn toàn bước gọi mạng.
  if (["msa", "elyby"].includes(type)) meta.refreshedAt = Date.now();

  return {
    access_token: token,
    uuid: uuid,
    name: name,
    meta,
  };
}

// ─── Cache token msmc (đọc/ghi/xoá theo uuid tài khoản) ────────────────
function msmcCacheFile(uuid) {
  return path.join(MSMC_CACHE_DIR, `${uuid}.json`);
}

// Lưu token thô của msmc (không phải access_token Minecraft) để lần sau
// authManager.refresh() có thể làm mới im lặng, không cần bật lại popup.
// Đây là refresh token thực sự (dùng được để lấy lại quyền truy cập tài
// khoản Microsoft mà không cần mật khẩu), nên PHẢI mã hoá bằng safeStorage
// trước khi ghi đĩa — tuyệt đối không lưu plaintext.
function saveMsmcToken(uuid, xboxManager) {
  try {
    const raw = xboxManager.save();
    const saved = saveSecret(msmcCacheFile(uuid), JSON.stringify(raw));
    if (!saved) {
      // OS keychain không khả dụng (safeStorage.isEncryptionAvailable() ==
      // false) -> cố tình KHÔNG fallback về lưu plaintext. Chấp nhận mất
      // khả năng refresh im lặng, lần sau sẽ phải bật lại popup đăng nhập.
      console.error(
        "[auth:saveMsmcToken] Encryption unavailable, msmc token not cached (will require popup login next time).",
      );
    }
  } catch (e) {
    // Cache lỗi không nên làm hỏng luồng đăng nhập chính — người dùng vẫn
    // đăng nhập được bình thường, chỉ là lần sau phải bật lại popup thay
    // vì refresh im lặng.
    console.error(
      `[auth:saveMsmcToken] Unable to cache msmc token: ${e?.message}`,
    );
  }
}

function loadMsmcToken(uuid) {
  const raw = loadSecret(msmcCacheFile(uuid));
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch (e) {
    return null;
  }
}

function clearMsmcToken(uuid) {
  deleteSecret(msmcCacheFile(uuid));
}

// Phương thức đăng nhập msa bằng user - password
async function loginWithMicrosoftAccount() {
  const authManager = new Auth("select_account");
  return await authManager
    .launch("electron", {
      width: 500,
      height: 650,
      resizable: false,
      autoHideMenuBar: true,
      title: "Đăng nhập Microsoft",
      icon: path.join(__dirname, "../assets/N0Launcher.png"),
      webPreferences: {
        partition: "persist:n0launcher-msa",
        nodeIntegration: false,
        contextIsolation: true,
      },
    })
    .then(async (xboxManager) => {
      const result = await xboxManager.getMinecraft();
      // Lưu lại token thô để refreshAccount() sau này có thể làm mới im
      // lặng mà không cần mở lại popup đăng nhập.
      saveMsmcToken(result.profile.id, xboxManager);
      return jsonData(
        result.mcToken,
        result.profile.id,
        result.profile.name,
        "msa",
        "msmc",
      );
    })
    .catch((err) => {
      const wrapped = lexicon.wrapError(err);
      if (wrapped.name === "error.gui.closed") {
        wrapped.message = MSA_AUTHERROR[3];
        throw new Error(wrapped.message);
      } else {
        console.error(
          "[auth:loginWithMicrosoftAccount] Login failed:",
          wrapped.name,
          wrapped.message,
        );
        throw new Error(wrapped.message);
      }
    });
}

// Làm mới token cho tài khoản đăng nhập bằng msmc (popup "select_account")
// — không mở lại popup, dùng token đã cache từ lần đăng nhập/refresh trước
// đó qua authManager.refresh(). Nếu refresh token đã bị thu hồi (đổi mật
// khẩu, gỡ quyền ứng dụng, hết hạn quá lâu...), msmc sẽ ném lỗi -> xoá cache
// hỏng và bắt buộc người dùng đăng nhập lại từ đầu bằng popup.
async function refreshMicrosoftAccountViaMsmc(uuid) {
  const cached = loadMsmcToken(uuid);
  if (!cached) throw new Error(MSA_AUTHERROR[0]);

  const authManager = new Auth("select_account");

  let xboxManager;
  try {
    xboxManager = await authManager.refresh(cached);
  } catch (err) {
    clearMsmcToken(uuid);
    const wrapped = lexicon.wrapError(err);
    throw new Error(wrapped?.message || MSA_AUTHERROR[0]);
  }

  const result = await xboxManager.getMinecraft();
  if (!result?.profile?.id || !result?.profile?.name)
    throw new Error(MSA_AUTHERROR[2]);

  // Token xoay vòng sau mỗi lần refresh -> phải ghi đè cache bằng token mới,
  // nếu không lần refresh kế tiếp sẽ dùng token cũ đã hết hiệu lực.
  saveMsmcToken(result.profile.id, xboxManager);

  return jsonData(
    result.mcToken,
    result.profile.id,
    result.profile.name,
    "msa",
    "msmc",
  );
}

function authFlowMSA(onDeviceCode) {
  const options = {
    flow: "sisu",
    authTitle: Titles.MinecraftJava,
    deviceType: "Win32",
  };

  // Truyền factory cache mã hoá thay vì MSA_CACHE_DIR (string) — prismarine-auth
  // sẽ gọi msaSecureCacheFactory({username, cacheName}) cho từng loại cache
  // nội bộ nó cần, tất cả đều đi qua safeStorage thay vì ghi JSON plaintext.
  return new Authflow(
    MSA_CACHE_KEY,
    msaSecureCacheFactory,
    options,
    (deviceCode) => {
      if (typeof onDeviceCode !== "function") return;
      onDeviceCode({
        userCode: deviceCode.user_code,
        verificationUri: deviceCode.verification_uri,
        message: deviceCode.message,
        expiresIn: deviceCode.expires_in,
        interval: deviceCode.interval,
      });
    },
  );
}

// Phương thức đăng nhập msa bằng device code (dùng cho console, mobile, web)
async function loginWithMicrosoftAuthentication(onDeviceCode) {
  const authflow = authFlowMSA(onDeviceCode);

  let result;
  try {
    result = await authflow.getMinecraftJavaToken({ fetchProfile: true });
  } catch (err) {
    throw new Error(err?.message || MSA_AUTHERROR[1]);
  }

  if (!result?.profile?.id || !result?.profile?.name)
    throw new Error(MSA_AUTHERROR[2]);

  return jsonData(
    result.token,
    result.profile.id,
    result.profile.name,
    "msa",
    "device",
  );
}

// Làm mới access token Microsoft — không cần nhập lại mật khẩu, miễn token chưa
// hết hạn hẳn. `knownUuid`/`knownName` (tuỳ chọn): nếu đã biết sẵn từ account
// đang lưu, bỏ qua `fetchProfile` để đỡ tốn 1 round-trip gọi API profile mỗi
// lần refresh — đây là phần lớn độ trễ "cảm giác chậm" so với msmc, vì
// getMinecraftJavaToken() vẫn phải chạy chuỗi XBL/XSTS/đăng nhập Minecraft
// dù có fetchProfile hay không, fetchProfile chỉ cộng thêm 1 request nữa.
async function refreshMicrosoftToken(knownUuid, knownName) {
  let needsReauth = false;
  const authflow = authFlowMSA(() => (needsReauth = true));

  const fetchProfile = !(knownUuid && knownName);

  let result;
  try {
    result = await authflow.getMinecraftJavaToken({ fetchProfile });
  } catch (err) {
    if (needsReauth) throw new Error(MSA_AUTHERROR[0]);
    throw new Error(err?.message || MSA_AUTHERROR[1]);
  }

  if (needsReauth) throw new Error(MSA_AUTHERROR[0]);

  const uuid = fetchProfile ? result?.profile?.id : knownUuid;
  const name = fetchProfile ? result?.profile?.name : knownName;

  if (!uuid || !name) throw new Error(MSA_AUTHERROR[2]);

  return jsonData(result.token, uuid, name, "msa", "device");
}

// Xoá cache token Microsoft — dùng khi người dùng bấm "Đăng xuất" hoặc gỡ
// 1 tài khoản khỏi danh sách, để lần đăng nhập Microsoft kế tiếp (của đúng
// tài khoản đó) bắt buộc phải xin mã mới/mở lại popup thay vì âm thầm dùng
// lại refresh token cũ.
//
// `uuid` + `provider`: BẮT BUỘC truyền cả 2 nếu muốn chỉ xoá đúng 1 tài
// khoản msmc — tài khoản loại này có cache riêng theo uuid
// (MSMC_CACHE_DIR/<uuid>.json), nên chỉ cần xoá đúng file đó, KHÔNG được
// đụng tới MSA_CACHE_DIR (sẽ xoá nhầm cache của mọi tài khoản msmc khác).
//
// Tài khoản loại "device" (device-code) dùng chung 1 cache cố định
// (MSA_CACHE_KEY) cho mọi tài khoản kiểu này — prismarine-auth không hỗ trợ
// phân biệt theo uuid — nên bắt buộc phải xoá toàn bộ cache device-code.
// Khi đó vẫn PHẢI giữ lại thư mục con "msmc" để không xoá nhầm cache của
// các tài khoản msmc khác đang lưu song song.
//
// Không truyền `uuid` (hoặc không rõ provider): coi như logout toàn bộ,
// xoá sạch cả device-code lẫn mọi tài khoản msmc (hành vi cũ, dùng khi
// không còn tài khoản Microsoft nào khác trong danh sách).
function logoutMicrosoft(uuid, provider) {
  if (uuid && provider === "msmc") {
    clearMsmcToken(uuid);
    return;
  }

  try {
    if (fs.existsSync(MSA_CACHE_DIR)) {
      for (const entry of fs.readdirSync(MSA_CACHE_DIR)) {
        if (entry === "msmc") continue; // giữ lại cache của các tài khoản msmc khác
        fs.rmSync(path.join(MSA_CACHE_DIR, entry), {
          recursive: true,
          force: true,
        });
      }
    }
  } catch (e) {
    logger(
      "ERROR",
      `[auth:logoutMicrosoft] Unable to clear login cache: ${e?.message}`,
    );
  }

  // An toàn: nếu có uuid nhưng provider không xác định là "msmc" (tài khoản
  // cũ thiếu field provider), vẫn dọn luôn file msmc trùng uuid nếu có.
  if (uuid) {
    clearMsmcToken(uuid);
  }
}

// Tạo UUID offline từ username — theo chuẩn của Mojang, để chơi offline mode
function offlineUuidFor(username) {
  const hash = crypto
    .createHash("md5")
    .update(`OfflinePlayer:${username}`, "utf8")
    .digest();
  hash[6] = (hash[6] & 0x0f) | 0x30; // đặt version = 3
  hash[8] = (hash[8] & 0x3f) | 0x80; // đặt variant theo RFC 4122
  const hex = hash.toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function loginOffline(username = "Player") {
  username = String(username || "").trim();
  // Kiểm tra lại ở main process (không chỉ dựa vào validate phía renderer) —
  // renderer có thể bị bypass, nên IPC handler tự nó phải an toàn.
  if (!/^[A-Za-z0-9_]{3,16}$/.test(username)) throw new Error(OFF_ACCERROR[0]);

  return jsonData("offline", offlineUuidFor(username), username, "mojang");
}

// ─── Cache token ely.by (đọc/ghi/xoá theo uuid tài khoản) ────────────────
function elybyCacheFile(uuid) {
  return path.join(ELYBY_CACHE_DIR, `${uuid}.json`);
}

function saveElyByToken(uuid, tokenData) {
  try {
    const saved = saveSecret(elybyCacheFile(uuid), JSON.stringify(tokenData));
    if (!saved) {
      // OS keychain không khả dụng (safeStorage.isEncryptionAvailable() ==
      // false) -> cố tình KHÔNG fallback về lưu plaintext. Chấp nhận mất
      // khả năng refresh im lặng, lần sau sẽ phải bật lại popup đăng nhập.
      logger(
        "ERROR",
        "[auth:saveElyByToken] Encryption unavailable, ely.by token not cached (will require popup login next time).",
      );
    }
  } catch (e) {
    // Cache lỗi không nên làm hỏng luồng đăng nhập chính — người dùng vẫn
    // đăng nhập được bình thường, chỉ là lần sau phải bật lại popup thay
    // vì refresh im lặng.
    logger(
      "ERROR",
      `[auth:saveElyByToken] Unable to cache ely.by token: ${e?.message}`,
    );
  }
}

function loadElyByToken(uuid) {
  const raw = loadSecret(elybyCacheFile(uuid));
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch (e) {
    return null;
  }
}

function clearElyByToken(uuid) {
  deleteSecret(elybyCacheFile(uuid));
}

async function loginWithElyBy(login, password) {
  if (!login || !password) {
    throw new Error(ELYBY_AUTHERROR[3]);
  }

  let res;
  try {
    res = await apiElyBy.ElyByLogin(login, password);
  } catch (e) {
    if (["HTTP 401: Unauthorized"].includes(e?.message))
      throw new Error(ELYBY_AUTHERROR[4]);
    else throw new Error(ELYBY_AUTHERROR[5]);
  }

  let data = {};
  try {
    data = await res.json();
  } catch (e) {}

  if (!res.ok) {
    const msg = data?.errorMessage || ELYBY_AUTHERROR[6];
    throw new Error(msg);
  }

  const profile = data.selectedProfile;
  if (!profile) {
    throw new Error(ELYBY_AUTHERROR[2]);
  }

  saveElyByToken(profile.id, data);

  return jsonData(data.accessToken, profile.id, profile.name, "elyby");
}

// Kiểm tra access token ely.by còn dùng được không — trả true/false, không
// throw, để gọi nhanh trước khi launch mà khỏi try/catch.
async function isElyByTokenValid(uuid, accessToken) {
  try {
    const cached = loadElyByToken(uuid);
    if (!cached?.clientToken) return false; // chưa có cache -> coi như không hợp lệ, đi refresh/login lại
    const res = await apiElyBy.ElyByTokenValid(accessToken, cached.clientToken);
    return res.status === 204;
  } catch (e) {
    logger("ERROR", `[auth:isElyByTokenValid] Network error: ${e?.message}`);
    return false;
  }
}

// Làm mới access token ely.by bằng clientToken đã lưu — không cần nhập lại
// mật khẩu, miễn token chưa bị thu hồi (đổi mật khẩu, đăng xuất trên web...).
// Nếu refresh thất bại (403) thì bắt buộc gọi lại loginWithElyBy().
async function refreshElyByToken(uuid, accessToken) {
  let res;
  try {
    const cached = loadElyByToken(uuid);
    if (!cached?.clientToken) throw new Error(ELYBY_AUTHERROR[0]);
    res = await apiElyBy.ElyByRefreshToken(accessToken, cached.clientToken);
  } catch (e) {
    throw new Error(e?.message || ELYBY_AUTHERROR[0]);
  }

  let data = {};
  try {
    data = await res.json();
  } catch (e) {}

  if (!res.ok) throw new Error(data?.errorMessage || ELYBY_AUTHERROR[1]);

  const profile = data.selectedProfile;
  if (!profile) {
    throw new Error(ELYBY_AUTHERROR[2]);
  }

  saveElyByToken(profile.id, data);

  return jsonData(data.accessToken, profile.id, profile.name, "elyby");
}

function logoutElyby(uuid) {
  try {
    logger("DEBUG", JSON.stringify({ uuid }, null, 2));

    const files = fs.readdirSync(ELYBY_CACHE_DIR);
    const count = files.filter((file) => file.endsWith(".json")).length;
    if (count === 1)
      fs.rmSync(ELYBY_CACHE_DIR, { recursive: true, force: true });
  } catch (e) {
    logger(
      "ERROR",
      `[auth:logoutElyby] Unable to clear login cache: ${e?.message}`,
    );
  }

  if (uuid) {
    clearElyByToken(uuid);
  }
}

// Điểm vào chung: nhận 1 account bất kỳ (msa/elyby/mojang-offline), tự kiểm
// tra và làm mới token nếu cần, trả về account mới để lưu đè lên account cũ.
// Ném lỗi rõ ràng nếu bắt buộc phải đăng nhập lại (session hết hạn hẳn).
async function refreshAccount(account) {
  if (!account?.meta?.type) return account;

  const { meta, access_token, uuid, name } = account;

  // Token vừa refresh gần đây (trong TOKEN_FRESH_MS) -> bỏ qua hoàn toàn,
  // không gọi bất kỳ request mạng nào. Đây là phần sửa chính cho cảm giác
  // "chậm hơn": trước đây hàm này refresh vô điều kiện mỗi lần được gọi
  // (mỗi lần launch, mỗi lần chọn tài khoản...), dù token vừa mới còn tươi.
  if (isTokenStillFresh(meta)) return account;

  if (meta?.type === "msa") {
    // Tài khoản đăng nhập qua popup msmc ("select_account") dùng luồng
    // refresh riêng (silent refresh bằng token cache theo uuid), khác với
    // luồng device code của prismarine-auth (cache dùng chung MSA_CACHE_KEY
    // cố định, không phân biệt theo từng tài khoản). Tài khoản cũ lưu trước
    // khi có field `provider` sẽ không khớp "msmc" -> tự động rơi về nhánh
    // device-code như hành vi trước đây, không bị breaking.
    if (meta?.provider === "msmc") {
      return await refreshMicrosoftAccountViaMsmc(uuid);
    }
    return await refreshMicrosoftToken(uuid, name);
  }

  if (meta?.type === "elyby") {
    // Chỉ gọi refreshElyByToken (tốn 1 request) khi token thật sự không
    // còn hợp lệ. Trước đây code gọi cả isElyByTokenValid LẪN
    // refreshElyByToken mỗi lần, dù token vẫn còn dùng được -> lãng phí
    // đúng 1 request mạng không cần thiết ở trường hợp phổ biến nhất.
    const valid = await isElyByTokenValid(uuid, access_token);
    return valid
      ? { ...account, meta: { ...meta, refreshedAt: Date.now() } }
      : await refreshElyByToken(uuid, access_token);
  }

  // "mojang" (offline) không có token thật -> không cần làm mới
  return account;
}

module.exports = {
  loginWithMicrosoftAccount,
  loginWithMicrosoftAuthentication,
  logoutMicrosoft,
  loginOffline,
  refreshElyByToken,
  refreshAccount,
  loginWithElyBy,
  logoutElyby,
};
