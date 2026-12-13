const fetchService = require("./fetchService");

const forgeUrl = fetchService("https://maven.minecraftforge.net");
const neoForgeUrl = fetchService("https://maven.neoforged.net");

const CACHE_TTL_MS = 10 * 60 * 1000;

// Metadata Maven khá lớn và trước đây bị tải lại mỗi lần đổi phiên bản MC
// trong modal tạo cấu hình. Cache promise để các lời gọi đồng thời dùng chung.
function cachedMavenVersions(client, route, label) {
  let promise = null;
  let loadedAt = 0;

  async function load() {
    const res = await client.get(route);
    const xml = await res.text();
    return [...xml.matchAll(/<version>([^<]+)<\/version>/g)].map((m) => m[1]);
  }

  return function () {
    if (!promise || Date.now() - loadedAt > CACHE_TTL_MS) {
      loadedAt = Date.now();
      promise = load().catch((e) => {
        promise = null;
        throw new Error(`couldn't fetch ${label} versions (${e.message})`);
      });
    }
    return promise;
  };
}

module.exports = {
  getListForgerVersions: cachedMavenVersions(
    forgeUrl,
    "/net/minecraftforge/forge/maven-metadata.xml",
    "Forge",
  ),
  getListNeoForgeVersions: cachedMavenVersions(
    neoForgeUrl,
    "/releases/net/neoforged/neoforge/maven-metadata.xml",
    "NeoForge",
  ),
};
