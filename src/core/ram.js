const os = require("os");
const fs = require("fs");
const path = require("path");

// Mức nền theo phiên bản Minecraft (dùng cho vanilla).
function versionBaseMB(gameVersion) {
  const [major = 0, minor = 0, patch = 0] = String(gameVersion)
    .split(".")
    .map((n) => parseInt(n, 10) || 0);
  // Kiểu đánh số mới theo năm (26.x...) luôn mới hơn mọi bản 1.x.
  if (major > 1) return 4096;
  if (minor > 20 || (minor === 20 && patch >= 5)) return 4096; // 1.20.5+
  if (minor >= 18) return 3584; // 1.18 - 1.20.4
  if (minor >= 13) return 2560; // 1.13 - 1.17.x
  return 2048; // <= 1.12.x
}

// Mức theo số mod đang bật (chỉ cho cấu hình có mod loader).
function modBaseMB(count) {
  if (count <= 30) return 4096;
  if (count <= 100) return 6144;
  if (count <= 200) return 8192;
  return 10240;
}

const SHADER_MOD = /(^|[-_ [\]+])(iris|oculus|optifine)([-_ +.]|$)/i;

// Các file mod đang bật trong <gameDir>/mods (bỏ qua *.jar.disabled).
function listEnabledMods(gameDir) {
  try {
    return fs
      .readdirSync(path.join(gameDir, "mods"), { withFileTypes: true })
      .filter((entry) => !entry.isDirectory() && /\.jar$/i.test(entry.name))
      .map((entry) => entry.name);
  } catch (e) {
    return []; // chưa có thư mục mods
  }
}

// Tính RAM đề xuất. Luôn chừa cho hệ điều hành ít nhất 2 GB hoặc 25% RAM máy;
// limited = true nghĩa là máy không đủ cho mức mong muốn (chỉ cảnh báo).
function planRam(profile, modFiles = [], totalMB = os.totalmem() / 1048576) {
  const modded = !!profile?.loader && profile.loader !== "vanilla";
  const modCount = modded ? modFiles.length : 0;
  const shader = modded && modFiles.some((name) => SHADER_MOD.test(name));

  let wantedMB = 2048;
  if (profile?.gameVersion) {
    wantedMB = modded
      ? modBaseMB(modCount) + (shader ? 1024 : 0)
      : versionBaseMB(profile.gameVersion);
  }

  const reserve = Math.max(2048, totalMB * 0.25);
  const capMB = Math.max(1024, Math.floor((totalMB - reserve) / 256) * 256);
  const ramMB = Math.min(wantedMB, capMB);
  return { ramMB, wantedMB, modCount, shader, limited: ramMB < wantedMB };
}

module.exports = { planRam, listEnabledMods };
