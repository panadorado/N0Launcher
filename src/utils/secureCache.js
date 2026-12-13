// main process
const path = require("path");
const { saveSecret, loadSecret, deleteSecret } = require("./secretStore");
const logger = require("./logger");

// Cache mã hoá dùng cho prismarine-auth (Authflow của loginWithMicrosoftAuthentication
// / refreshMicrosoftToken — luồng device code). Mặc định prismarine-auth ghi
// các file <hash>_live-cache.json, <hash>_xbl-cache.json, <hash>_mca-cache.json...
// dưới dạng JSON PLAINTEXT, chứa access_token/refresh_token/XSTS token — ai
// đọc được thư mục cache là lấy lại được quyền truy cập tài khoản Microsoft
// mà không cần mật khẩu. Class này thay thế cơ chế lưu mặc định đó bằng
// safeStorage (qua secretStore dùng chung), theo đúng interface bắt buộc mà
// prismarine-auth yêu cầu (xem docs/API.md mục "Cache"):
//   getCached(): Promise<any>
//   setCached(value): Promise<void>
//   setCachedPartial(value): Promise<void>
class SecureFileCache {
  constructor(filePath) {
    this.filePath = filePath;
  }

  async getCached() {
    const raw = loadSecret(this.filePath);
    // Không có cache (chưa từng đăng nhập) hoặc keychain không khả dụng ->
    // trả về rỗng, KHÔNG throw. prismarine-auth coi đây là trạng thái "lần
    // đầu chạy" và sẽ tự xin đăng nhập lại — hành vi an toàn, không phá vỡ
    // luồng khi chưa có gì để đọc.
    if (!raw) return {};
    try {
      return JSON.parse(raw);
    } catch (e) {
      logger("ERROR", `[secureCache] Cache bị hỏng, bỏ qua: ${this.filePath}`);
      return {};
    }
  }

  async setCached(value) {
    const saved = saveSecret(this.filePath, JSON.stringify(value));
    if (!saved) {
      // Khác với getCached — ở đây PHẢI báo lỗi rõ ràng. Nếu âm thầm bỏ qua,
      // người dùng sẽ tưởng token đã được lưu an toàn trong khi thực ra
      // không có gì được ghi xuống đĩa cả (safeStorage không khả dụng).
      throw new Error(
        "Không thể mã hoá cache đăng nhập Microsoft: safeStorage không khả dụng trên hệ thống này.",
      );
    }
  }

  async setCachedPartial(value) {
    const current = await this.getCached();
    await this.setCached({ ...current, ...value });
  }

  async reset() {
    deleteSecret(this.filePath);
  }
}

// Factory truyền vào `new Authflow(username, cacheFactory, options, cb)`
// thay vì truyền thẳng đường dẫn string. prismarine-auth sẽ tự gọi hàm này
// riêng cho từng loại cache nội bộ nó cần (live-cache, xbl-cache,
// mca-cache...), mỗi loại tương ứng 1 file .enc riêng trong baseDir.
function createSecureCacheFactory(baseDir) {
  return ({ username, cacheName }) => {
    const safeUsername = String(username || "default").replace(
      /[^a-zA-Z0-9_-]/g,
      "_",
    );
    const filePath = path.join(baseDir, `${safeUsername}_${cacheName}.enc`);
    return new SecureFileCache(filePath);
  };
}

module.exports = { createSecureCacheFactory, SecureFileCache };
