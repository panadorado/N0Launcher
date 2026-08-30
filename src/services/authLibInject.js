const fetchService = require("./fetchService");
const path = require("path");
const fs = require("fs");

// Helper nhỏ
async function fileExists(path) {
  try {
    await fs.promises.access(path);
    return true;
  } catch {
    return false;
  }
}

/**
 * Fetch download authlibinjector
 * @returns
 */
const api = fetchService("https://api.github.com");
const route = "/repos/yushijinhun/authlib-injector/releases/latest";

module.exports = {
  getFileInfo: async function () {
    const res = await api.get(route, {
      headers: { "User-Agent": "Minecraft-Launcher" },
      signal: AbortSignal.timeout(15_000),
    });

    if (!res.ok) throw new Error("Không thể lấy thông tin release mới nhất");

    const data = await res.json();

    // Lấy asset JAR
    const asset = data.assets.find((a) => a.name.endsWith(".jar"));

    if (!asset) throw new Error("Không tìm thấy file JAR trong release");

    return {
      version: data.tag_name, // ví dụ: v1.2.8
      downloadUrl: asset.browser_download_url,
      fileName: asset.name,
    };
  },
  downloadFile: async function (gameDir) {
    const jarPath = path.join(gameDir, "authlib-injector.jar");

    await fs.promises.mkdir(gameDir, { recursive: true });

    // Kiểm tra đã có file chưa
    if (await fileExists(jarPath)) return jarPath;

    // "Đang lấy thông tin authlib-injector mới nhất..."
    const authlibGithub = await this.getFileInfo();
    const { downloadUrl } = authlibGithub;

    // `Tìm thấy phiên bản ${version}, đang tải ${fileName}...`
    const res = await fetch(downloadUrl, {
      signal: AbortSignal.timeout(60_000), // 60 giây
    });

    if (!res.ok) throw new Error(`Tải thất bại: ${res.status}`);

    const buffer = Buffer.from(await res.arrayBuffer());

    await fs.promises.writeFile(jarPath, buffer);

    return jarPath;
  },
};
