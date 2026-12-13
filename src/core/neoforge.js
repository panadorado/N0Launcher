// Quy tắc số phiên bản NeoForge (https://neoforged.net/news/26.1release/):
//   Minecraft 1.21   -> 21.0.<build>      Minecraft 1.21.1 -> 21.1.<build>
//   Minecraft 26.1   -> 26.1.0.<build>    Minecraft 26.1.2 -> 26.1.2.<build>
// Trả về null nếu không xác định được (snapshot, rc...) để không gợi ý sai.
function neoForgePrefix(mcVersion) {
  const match = /^(\d+)\.(\d+)(?:\.(\d+))?$/.exec(String(mcVersion));
  if (!match) return null;
  const [, major, minor, patch = "0"] = match;
  if (major === "1") return `${minor}.${patch}.`;
  return Number(major) >= 26 ? `${major}.${minor}.${patch}.` : null;
}

module.exports = { neoForgePrefix };
