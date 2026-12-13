// Tin phiên bản cho trang chủ. Chỉ đọc metadata/changelog từ nguồn chính thức;
// không có dữ liệu thì trả null chứ không suy diễn. Không phụ thuộc Electron:
// hàm tải và nơi lưu cache được truyền vào (xem controller/newsHandlers.js).
const fs = require("fs");
const { neoForgePrefix } = require("../core/neoforge");

const TTL_MS = 30 * 60 * 1000;
const RETRY_MS = 2 * 60 * 1000; // khi changelog lỗi tạm thời
const MAX_ENTRIES = 40;
const MAX_TEXT = 16000;
const TABS = ["vanilla", "forge", "neoforge", "fabric"];

// Máy chủ được phép gọi và được phép mở trong trình duyệt.
const FETCH_HOSTS = new Set([
  "piston-meta.mojang.com",
  "launchercontent.mojang.com",
  "files.minecraftforge.net",
  "maven.minecraftforge.net",
  "maven.neoforged.net",
  "meta.fabricmc.net",
  "api.github.com",
  "api.modrinth.com",
]);
const LINK_HOSTS = new Set([
  ...FETCH_HOSTS,
  "www.minecraft.net",
  "neoforged.net",
  "fabricmc.net",
  "github.com",
  "modrinth.com",
]);

const HOME = {
  vanilla: "https://www.minecraft.net/en-us/articles",
  forge: "https://files.minecraftforge.net/",
  neoforge: "https://neoforged.net/news/",
  fabric: "https://fabricmc.net/blog/",
};

function isAllowed(url, hosts = LINK_HOSTS) {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" && hosts.has(parsed.hostname) && !parsed.username;
  } catch (e) {
    return false;
  }
}

class NewsError extends Error {
  constructor(code, status) {
    super(status ? `${code} (HTTP ${status})` : code);
    this.code = code;
  }
}

const isBuild = (v) => /^\d+(\.\d+)+$/.test(v);

function compareVersion(a, b) {
  const x = a.split(/[.-]/).map((n) => parseInt(n, 10) || 0);
  const y = b.split(/[.-]/).map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) - (y[i] || 0);
  }
  return 0;
}

// Bản vá của Mojang là HTML: đổi sang chữ thuần, giao diện không dựng HTML ngoài.
function htmlToText(html) {
  const entities = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
  return String(html)
    .replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/gi, "")
    .replace(/<li[^>]*>\s*/gi, "- ")
    .replace(/<\/(p|li|h[1-6]|ul|ol|div)>|<br\s*\/?>/gi, "\n")
    .replace(/<[^>]*>/g, "")
    .replace(/&(#x?[0-9a-f]+|\w+);/gi, (all, name) => {
      if (name[0] !== "#") return entities[name.toLowerCase()] ?? all;
      const code = name[1].toLowerCase() === "x" ? parseInt(name.slice(2), 16) : Number(name.slice(1));
      return code <= 0x10ffff ? String.fromCodePoint(code) : all;
    })
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

const clip = (text) => ({
  text: String(text).slice(0, MAX_TEXT),
  truncated: String(text).length > MAX_TEXT,
});

function createVersionNews({ fetchText, cacheFile = null, now = Date.now }) {
  let cache = null;
  const pending = new Map();

  function loadCache() {
    if (cache) return cache;
    try {
      cache = new Map(Object.entries(JSON.parse(fs.readFileSync(cacheFile, "utf8"))));
    } catch (e) {
      cache = new Map();
    }
    return cache;
  }

  function saveCache() {
    if (!cacheFile) return;
    const newest = [...cache].sort((a, b) => b[1].time - a[1].time).slice(0, MAX_ENTRIES);
    cache = new Map(newest);
    try {
      fs.writeFileSync(cacheFile, JSON.stringify(Object.fromEntries(newest)));
    } catch (e) {
      console.error("[versionNews] cannot write cache:", e.message);
    }
  }

  async function text(url) {
    if (!isAllowed(url, FETCH_HOSTS)) throw new NewsError("invalid");
    let res;
    try {
      res = await fetchText(url);
    } catch (e) {
      throw new NewsError("offline");
    }
    const { status, body } = res;
    if (status === 404) throw new NewsError("notFound", status);
    if (status === 429 || status === 403) throw new NewsError("rateLimited", status);
    if (status < 200 || status >= 300) throw new NewsError("http", status);
    return body;
  }

  async function json(url) {
    const body = await text(url);
    try {
      return JSON.parse(body);
    } catch (e) {
      throw new NewsError("invalid");
    }
  }

  // Changelog lỗi không được làm mất phần metadata đã lấy được.
  async function optional(result, task) {
    try {
      await task();
    } catch (e) {
      const code = e instanceof NewsError ? e.code : "invalid";
      if (code !== "notFound") {
        result.changelogError = code;
        result.partial = true;
      }
    }
  }

  const providers = {
    async vanilla(result, version) {
      result.sourceUrl = "https://piston-meta.mojang.com/mc/game/version_manifest_v2.json";
      const manifest = await json(result.sourceUrl);
      if (!Array.isArray(manifest.versions) || !manifest.latest) throw new NewsError("invalid");
      const selected = manifest.versions.find((v) => v.id === version);
      result.rows = [
        { key: "gameVersion", value: selected?.id, tag: selected?.type },
        { key: "releaseDate", value: selected?.releaseTime, type: "date" },
        { key: "latestRelease", value: manifest.latest.release },
        { key: "latestSnapshot", value: manifest.latest.snapshot },
      ];
      const notesUrl = "https://launchercontent.mojang.com/v2/javaPatchNotes.json";
      result.changelogUrl = notesUrl;
      await optional(result, async () => {
        const entry = (await json(notesUrl)).entries?.find((e) => e.version === version);
        if (!entry?.contentPath) return;
        const url = new URL(entry.contentPath, "https://launchercontent.mojang.com/v2/").href;
        result.changelogUrl = url;
        const note = await json(url);
        if (note.body) result.changelog = { title: note.title, ...clip(htmlToText(note.body)) };
      });
    },

    async forge(result, version, installed) {
      result.sourceUrl = "https://files.minecraftforge.net/net/minecraftforge/forge/promotions_slim.json";
      const { promos } = await json(result.sourceUrl);
      if (!promos) throw new NewsError("invalid");
      const latest = promos[`${version}-latest`];
      const recommended = promos[`${version}-recommended`];
      result.rows = [
        { key: "latest", value: latest },
        { key: "recommended", value: recommended },
      ];
      const build = installed || recommended || latest;
      if (!build || !isBuild(build) || !isBuild(version)) return;
      const full = `${version}-${build}`;
      result.changelogUrl = `https://maven.minecraftforge.net/net/minecraftforge/forge/${full}/forge-${full}-changelog.txt`;
      await optional(result, async () => {
        result.changelog = { title: `Forge ${build}`, ...clip(await text(result.changelogUrl)) };
      });
    },

    async neoforge(result, version, installed) {
      // 1.20.1 là nhánh NeoForge cũ, phát hành dưới tên gói "forge".
      const legacy = version === "1.20.1";
      const artifact = legacy ? "forge" : "neoforge";
      const base = `https://maven.neoforged.net/releases/net/neoforged/${artifact}`;
      result.sourceUrl = `${base}/maven-metadata.xml`;
      const prefix = legacy ? `${version}-` : neoForgePrefix(version);
      if (!prefix) {
        result.notes.push("unknownRule");
        return;
      }
      const xml = await text(result.sourceUrl);
      if (!xml.includes("<metadata")) throw new NewsError("invalid");
      const builds = [...xml.matchAll(/<version>([^<]+)<\/version>/g)]
        .map((m) => m[1])
        .filter((v) => v.startsWith(prefix) && !/alpha|snapshot|pre|rc/i.test(v))
        .map((v) => (legacy ? v.slice(prefix.length) : v))
        .sort(compareVersion);
      const stable = builds.filter(isBuild).pop();
      const beta = builds.filter((v) => /-beta$/.test(v)).pop();
      result.rows = [
        { key: "latestStable", value: stable },
        { key: "latestBeta", value: beta },
        { key: "buildCount", value: String(builds.length) },
      ];
      if (legacy) result.notes.push("legacy");
      if (!builds.length) result.notes.push("noBuilds");

      const build = installed || stable || beta;
      if (!build || !/^[\w.+-]+$/.test(build)) return;
      const full = legacy ? `${version}-${build}` : build;
      result.changelogUrl = `${base}/${full}/${artifact}-${full}-changelog.txt`;
      await optional(result, async () => {
        result.changelog = { title: `NeoForge ${build}`, ...clip(await text(result.changelogUrl)) };
      });
    },

    async fabric(result, version, installed) {
      result.sourceUrl = `https://meta.fabricmc.net/v2/versions/loader/${encodeURIComponent(version)}`;
      const list = await json(result.sourceUrl);
      if (!Array.isArray(list)) throw new NewsError("invalid");
      const newest = list[0]?.loader;
      const stable = list.find((x) => x.loader?.stable === true)?.loader.version;
      result.rows = [
        { key: "latest", value: newest?.version, tag: newest && (newest.stable ? "stable" : "beta") },
        { key: "latestStable", value: stable },
      ];
      if (!list.length) result.notes.push("noBuilds");

      const build = list.length ? installed || stable : null;
      if (build && /^[\w.+-]+$/.test(build)) {
        result.changelogUrl = `https://github.com/FabricMC/fabric-loader/releases/tag/${encodeURIComponent(build)}`;
        await optional(result, async () => {
          const release = await json(
            `https://api.github.com/repos/FabricMC/fabric-loader/releases/tags/${encodeURIComponent(build)}`,
          );
          if (release.body) {
            result.changelog = { title: `Fabric Loader ${build}`, date: release.published_at, ...clip(release.body) };
          }
        });
      }

      // Fabric API là mod riêng, có số phiên bản và changelog riêng.
      result.fabricApi = { url: "https://modrinth.com/mod/fabric-api" };
      await optional(result, async () => {
        const query = new URLSearchParams({
          game_versions: JSON.stringify([version]),
          loaders: JSON.stringify(["fabric"]),
        });
        const versions = await json(`https://api.modrinth.com/v2/project/fabric-api/version?${query}`);
        const api = versions
          .filter((v) => v.game_versions?.includes(version))
          .sort((a, b) => String(b.date_published).localeCompare(a.date_published))[0];
        if (!api) return;
        result.fabricApi = {
          url: `https://modrinth.com/mod/fabric-api/version/${encodeURIComponent(api.id)}`,
          version: api.version_number,
          tag: api.version_type,
          date: api.date_published,
          ...clip(api.changelog || ""),
        };
      });
    },
  };

  async function load(tab, version, installed) {
    const result = {
      tab,
      gameVersion: version,
      rows: [],
      notes: [],
      changelog: null,
      changelogUrl: null,
      sourceUrl: null,
      homeUrl: HOME[tab],
    };
    await providers[tab](result, version, installed);
    return result;
  }

  async function get({ tab, gameVersion, loaderVersion = null, force = false }) {
    if (!TABS.includes(tab) || !gameVersion) return { error: "invalid", data: null, homeUrl: HOME.vanilla };
    const installed = tab === "vanilla" ? null : loaderVersion;
    const key = `${tab}|${gameVersion}|${installed || ""}`;
    const old = loadCache().get(key);
    const ttl = old?.data.partial ? RETRY_MS : TTL_MS;
    if (!force && old && now() - old.time < ttl) return { data: old.data, time: old.time };

    if (!pending.has(key)) {
      pending.set(
        key,
        load(tab, gameVersion, installed)
          .then((data) => {
            const entry = { data, time: now() };
            cache.set(key, entry);
            saveCache();
            return entry;
          })
          .finally(() => pending.delete(key)),
      );
    }
    try {
      return await pending.get(key);
    } catch (e) {
      const error = e instanceof NewsError ? e.code : "invalid";
      if (old) return { data: old.data, time: old.time, stale: true, error };
      return { data: null, error, homeUrl: HOME[tab] };
    }
  }

  return { get };
}

module.exports = { createVersionNews, isAllowed, htmlToText };
