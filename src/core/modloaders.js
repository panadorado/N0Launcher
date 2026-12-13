const {
  getVersionList,
  getFabricGames,
  getLoaderArtifactListFor,
} = require("@xmcl/installer");
const {
  getListForgerVersions,
  getListNeoForgeVersions,
} = require("../services/modloader");
const { fetchVersionListWithFallback } = require("./network");
const { neoForgePrefix } = require("./neoforge");

// ---- Vanilla ----
// Trả về danh sách phiên bản Minecraft chính thức, gồm cả release & snapshot.
async function getVanillaVersions() {
  // Đi qua proxy/mirror trong Cài đặt, giống lúc cài game.
  const list = await fetchVersionListWithFallback(getVersionList);
  return list.versions.map((v) => ({
    id: v.id,
    type: v.type === "release" ? "release" : "snapshot",
    releaseTime: v.releaseTime,
  }));
}

// So sánh SỐ theo từng phần, mới nhất đứng trước (21.1.100 trước 21.1.9).
function compareVersionDesc(a, b) {
  const pa = a.split(".").map(Number);
  const pb = b.split(".").map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const diff = (pb[i] || 0) - (pa[i] || 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

async function getForgeVersionsFor(mcVersion) {
  const all = await getListForgerVersions();
  const prefix = `${mcVersion}-`;
  return all
    .filter((v) => v.startsWith(prefix))
    .map((v) => v.slice(prefix.length))
    .sort(compareVersionDesc)
    .map((version, i) => ({ version, type: i === 0 ? "latest" : "common" }));
}

async function getNeoForgeVersionsFor(mcVersion) {
  const all = await getListNeoForgeVersions();
  const prefix = neoForgePrefix(mcVersion); // '1.21.1' -> '21.1.'
  if (!prefix) return [];
  return all
    .filter((v) => v.startsWith(prefix) && /^\d+(\.\d+)+$/.test(v)) // bỏ beta/alpha
    .sort(compareVersionDesc);
}

async function getFabricSupportedGameVersions() {
  return await getFabricGames(); // ['1.21.3', '1.20.1', ...]
}

async function getFabricLoaderVersionsFor(mcVersion) {
  const artifacts = await getLoaderArtifactListFor(mcVersion);
  return artifacts.map((a) => ({
    version: a.loader.version,
    stable: a.loader.stable,
  }));
}

async function getLoaderVersionsFor(loader, mcVersion) {
  switch (loader) {
    case "forge":
      return getForgeVersionsFor(mcVersion);
    case "neoforge":
      return (await getNeoForgeVersionsFor(mcVersion)).map((version) => ({
        version,
        type: "release",
      }));
    case "fabric":
      return getFabricLoaderVersionsFor(mcVersion);
    case "vanilla":
    default:
      return [];
  }
}

module.exports = {
  getVanillaVersions,
  getForgeVersionsFor,
  getNeoForgeVersionsFor,
  getFabricSupportedGameVersions,
  getFabricLoaderVersionsFor,
  getLoaderVersionsFor,
};
