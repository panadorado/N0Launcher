// main process
const { safeStorage } = require("electron");
const fs = require("fs");
const path = require("path");
const logger = require("./logger");

// Mã hoá 1 chuỗi bí mật (token, refresh token...) bằng OS keychain
// (safeStorage — Keychain trên macOS, DPAPI trên Windows, libsecret/kwallet
// trên Linux) rồi ghi xuống đĩa dưới dạng nhị phân đã mã hoá. Không bao giờ
// ghi plaintext xuống đĩa.
// Trả về true nếu lưu thành công, false nếu keychain không khả dụng (không
// throw — để caller tự quyết định fallback, ví dụ bắt đăng nhập lại thay vì
// lưu tạm dạng không an toàn).
function saveSecret(keyPath, secret) {
  if (!safeStorage.isEncryptionAvailable()) {
    logger(
      "ERROR",
      `[secretStore] Encryption unavailable, refusing to persist plaintext secret: ${keyPath}`,
    );
    return false;
  }

  fs.mkdirSync(path.dirname(keyPath), { recursive: true });
  const encrypted = safeStorage.encryptString(secret);
  fs.writeFileSync(keyPath, encrypted);
  return true;
}

// Đọc lại và giải mã secret đã lưu bằng saveSecret(). Trả về null nếu file
// chưa tồn tại, keychain hiện không khả dụng, hoặc giải mã thất bại (ví dụ
// dữ liệu bị hỏng, hoặc được mã hoá trên máy/OS-user khác — safeStorage gắn
// với keychain của từng máy/user, không portable giữa các máy).
function loadSecret(keyPath) {
  if (!fs.existsSync(keyPath) || !safeStorage.isEncryptionAvailable()) {
    return null;
  }

  try {
    const encrypted = fs.readFileSync(keyPath);
    return safeStorage.decryptString(encrypted);
  } catch (e) {
    logger(
      "ERROR",
      `[secretStore] Failed to decrypt secret at ${keyPath}: ${e?.message}`,
    );
    return null;
  }
}

// Xoá secret đã lưu — dùng khi đăng xuất hoặc khi cache bị hỏng cần bỏ đi.
function deleteSecret(keyPath) {
  try {
    fs.rmSync(keyPath, { force: true });
  } catch (e) {
    // bỏ qua — file có thể chưa từng tồn tại
  }
}

module.exports = {
  saveSecret,
  loadSecret,
  deleteSecret,
};
