const { app } = require("electron");
const { Auth, lexicon } = require("msmc");
const { Authflow, Titles } = require("prismarine-auth");
const path = require("path");
const fs = require("fs");
const crypto = require("crypto");
const apiElyBy = require("../services/apiElyBy");
const { t, currentLocale } = require("../i18n");

// Thư mục cache token của prismarine-auth — cho phép giữ đăng nhập giữa các
// lần mở launcher (refresh token còn hạn thì không cần hiện lại mã nữa),
// khác với cách msmc cũ dùng (không cache, phải đăng nhập lại mỗi lần token
// hết hạn).
const MSA_CACHE_DIR = path.join(app.getPath("userData"), "msa-cache");
const MSA_CACHE_KEY = "n0launcher";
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

function jsonData(token, secret, uuid, name, type) {
  return type === "elyby"
    ? {
        access_token: token,
        client_token: secret,
        uuid: uuid,
        name: name,
        meta: { type },
      }
    : {
        access_token: token,
        uuid: uuid,
        name: name,
        meta: { type },
      };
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
      return jsonData(
        result.mcToken,
        "",
        result.profile.id,
        result.profile.name,
        "msa",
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

function authFlowMSA(onDeviceCode) {
  return new Authflow(
    MSA_CACHE_KEY,
    MSA_CACHE_DIR,
    {
      flow: "live",
      authTitle: Titles.MinecraftNintendoSwitch,
      deviceType: "Nintendo",
    },
    (deviceCode) => {
      if (typeof onDeviceCode !== "function") return;
      onDeviceCode({
        userCode: deviceCode.user_code ?? deviceCode.userCode,
        verificationUri:
          deviceCode.verification_uri ?? deviceCode.verificationUri,
        message: deviceCode.message,
        expiresIn: deviceCode.expires_in ?? deviceCode.expiresIn,
        interval: deviceCode.interval,
      });
    },
  );
}

async function refreshMicrosoftToken() {
  let needsReauth = false;
  const authflow = authFlowMSA(() => (needsReauth = true));

  let result;
  try {
    result = await authflow.getMinecraftJavaToken({ fetchProfile: true });
  } catch (err) {
    if (needsReauth) throw new Error(MSA_AUTHERROR[0]);
    throw new Error(err?.message || MSA_AUTHERROR[1]);
  }

  if (needsReauth) throw new Error(MSA_AUTHERROR[0]);

  if (!result?.profile?.id || !result?.profile?.name)
    throw new Error(MSA_AUTHERROR[2]);

  return jsonData(
    result.token,
    "",
    result.profile.id,
    result.profile.name,
    "msa",
  );
}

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
    "",
    result.profile.id,
    result.profile.name,
    "msa",
  );
}

// Xoá cache token Microsoft — dùng khi người dùng bấm "Đăng xuất", để lần
// đăng nhập Microsoft kế tiếp bắt buộc phải xin mã mới thay vì âm thầm dùng
// lại refresh token cũ (đăng xuất thật sự, không chỉ xoá tài khoản đang hiển
// thị trong config như trước đây).
function logoutMicrosoft() {
  try {
    // const stats = fs.statSync(path.resolve(targetPath));
    // if (!stats.isFile() || !stats.isDirectory()) return;
    fs.rmSync(MSA_CACHE_DIR, { recursive: true, force: true });
  } catch (e) {
    console.error(
      `[auth:logoutMicrosoft] Unable to clear login cache: ${e?.message}`,
    );
  }
}

function loginOffline(username = "Player") {
  username = String(username || "").trim();
  // Kiểm tra lại ở main process (không chỉ dựa vào validate phía renderer) —
  // renderer có thể bị bypass, nên IPC handler tự nó phải an toàn.
  if (!/^[A-Za-z0-9_]{3,16}$/.test(username)) throw new Error(OFF_ACCERROR[0]);

  return jsonData("offline", "", offlineUuidFor(username), username, "mojang");
}

// Kiểm tra access token ely.by còn dùng được không — trả true/false, không
// throw, để gọi nhanh trước khi launch mà khỏi try/catch.
async function isElyByTokenValid(accessToken, clientToken) {
  try {
    const res = await apiElyBy.ElyByTokenValid(accessToken, clientToken);
    return res.status === 204; // ely.by trả 204 nếu token hợp lệ
  } catch (e) {
    console.error("[auth:isElyByTokenValid] Network error:", e?.message);
    return false;
  }
}

// Làm mới access token ely.by bằng clientToken đã lưu — không cần nhập lại
// mật khẩu, miễn token chưa bị thu hồi (đổi mật khẩu, đăng xuất trên web...).
// Nếu refresh thất bại (403) thì bắt buộc gọi lại loginWithElyBy().
async function refreshElyByToken(accessToken, clientToken) {
  let res;
  try {
    res = await apiElyBy.ElyByRefreshToken(accessToken, clientToken);
  } catch (e) {
    throw new Error(ELYBY_AUTHERROR[0]);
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

  return jsonData(
    data.accessToken,
    data.clientToken,
    profile.id,
    profile.name,
    "elyby",
  );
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

  return jsonData(
    data.accessToken,
    data.clientToken,
    profile.id,
    profile.name,
    "elyby",
  );
}

// Điểm vào chung: nhận 1 account bất kỳ (msa/elyby/mojang-offline), tự kiểm
// tra và làm mới token nếu cần, trả về account mới để lưu đè lên account cũ.
// Ném lỗi rõ ràng nếu bắt buộc phải đăng nhập lại (session hết hạn hẳn).
async function refreshAccount(account) {
  if (!account?.meta?.type) return account;

  const { meta, access_token, client_token } = account;

  if (meta?.type === "msa") {
    return await refreshMicrosoftToken();
  }

  if (meta?.type === "elyby") {
    const valid = await isElyByTokenValid(access_token, client_token);
    const refresh = await refreshElyByToken(access_token, client_token);
    return valid ? account : refresh;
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
};
