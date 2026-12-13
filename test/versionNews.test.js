// Dữ liệu mẫu theo đúng cấu trúc của các nguồn chính thức; không gọi mạng.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { createVersionNews, isAllowed, htmlToText } = require("../src/services/versionNews");
const { neoForgePrefix } = require("../src/core/neoforge");

const xml = (...v) => `<metadata>${v.map((x) => `<version>${x}</version>`).join("")}</metadata>`;
const ROUTES = {
  "version_manifest_v2.json": { latest: { release: "26.4", snapshot: "26.4.1-rc-1" }, versions: [{ id: "1.21.1", type: "release", releaseTime: "2024-08-08T00:00:00Z" }] },
  "javaPatchNotes.json": { entries: [{ version: "1.21.1", contentPath: "javaPatchNotes/1-21-1.json" }] },
  "javaPatchNotes/1-21-1.json": { title: "Minecraft 1.21.1", body: "<p>Fix &amp; more</p><ul><li>One</li></ul><script>x()</script>" },
  "promotions_slim.json": { promos: { "1.21.1-latest": "52.1.21", "1.21.1-recommended": "52.1.20" } },
  "forge-1.21.1-52.1.20-changelog.txt": "52.1.20 changes",
  "neoforge/maven-metadata.xml": xml("21.0.167", "21.1.9", "21.1.100", "21.1.101-beta", "21.10.5", "26.1.0.3-beta", "26.1.2.7"),
  "neoforge-21.1.100-changelog.txt": "- 21.1.100 change",
  "/v2/versions/loader/1.21.1": [{ loader: { version: "0.20.1", stable: true } }, { loader: { version: "0.20.0", stable: false } }],
  "fabric-loader/releases/tags/0.20.1": { body: "- Revert", published_at: "2026-10-19T19:02:45Z" },
  "project/fabric-api/version": [{ id: "abc", version_number: "0.116.19+1.21.1", version_type: "release", date_published: "2026-12-04", game_versions: ["1.21.1"], changelog: "- Bump" }],
};

function setup({ override = {}, cacheFile = null, clock = { t: 1000 } } = {}) {
  const calls = [];
  const fetchText = async (url) => {
    calls.push(url);
    const bare = url.split("?")[0];
    const find = (table) => Object.keys(table).find((k) => bare.endsWith(k));
    const hit = find(override) ?? null;
    const value = hit ? override[hit] : ROUTES[find(ROUTES)];
    if (value instanceof Error) throw value;
    if (typeof value === "number") return { status: value, body: "" };
    if (value === undefined) return { status: 404, body: "" };
    return { status: 200, body: typeof value === "string" ? value : JSON.stringify(value) };
  };
  return { news: createVersionNews({ fetchText, cacheFile, now: () => clock.t }), calls, clock };
}

const rows = (r) => Object.fromEntries(r.data.rows.map((x) => [x.key, x.value]));

test("NeoForge prefix only matches the selected Minecraft version", () => {
  assert.equal(neoForgePrefix("1.21"), "21.0.");
  assert.equal(neoForgePrefix("1.21.1"), "21.1.");
  assert.equal(neoForgePrefix("26.1"), "26.1.0.");
  assert.equal(neoForgePrefix("26.1.2"), "26.1.2.");
  assert.equal(neoForgePrefix("26.4.1-rc-1"), null);
});

test("vanilla: exact patch note as plain text", async () => {
  const r = await setup().news.get({ tab: "vanilla", gameVersion: "1.21.1" });
  assert.equal(rows(r).latestRelease, "26.4");
  assert.equal(r.data.changelog.text, "Fix & more\n- One");
  assert.ok(!r.data.changelog.text.includes("<"));
});

test("forge: latest and recommended, changelog of the recommended build", async () => {
  const r = await setup().news.get({ tab: "forge", gameVersion: "1.21.1" });
  assert.deepEqual(rows(r), { latest: "52.1.21", recommended: "52.1.20" });
  assert.equal(r.data.changelog.text, "52.1.20 changes");
});

test("neoforge: stable and beta are separated, numeric order", async () => {
  const r = await setup().news.get({ tab: "neoforge", gameVersion: "1.21.1" });
  assert.deepEqual(rows(r), { latestStable: "21.1.100", latestBeta: "21.1.101-beta", buildCount: "3" });
  assert.equal(r.data.changelog.title, "NeoForge 21.1.100");
});

test("fabric: loader and Fabric API are separate", async () => {
  const r = await setup().news.get({ tab: "fabric", gameVersion: "1.21.1" });
  assert.equal(rows(r).latestStable, "0.20.1");
  assert.equal(r.data.changelog.title, "Fabric Loader 0.20.1");
  assert.equal(r.data.fabricApi.version, "0.116.19+1.21.1");
});

test("missing changelog (404) is not an error; 429 marks it partial", async () => {
  const missing = await setup({ override: { "forge-1.21.1-52.1.20-changelog.txt": 404 } }).news.get({ tab: "forge", gameVersion: "1.21.1" });
  assert.equal(missing.data.changelog, null);
  assert.ok(!missing.data.partial);
  const limited = await setup({ override: { "releases/tags/0.20.1": 429 } }).news.get({ tab: "fabric", gameVersion: "1.21.1" });
  assert.equal(limited.data.changelogError, "rateLimited");
  assert.equal(rows(limited).latestStable, "0.20.1");
});

test("offline: error without cache, stale data with cache", async () => {
  const offline = { "promotions_slim.json": new Error("ENOTFOUND") };
  const none = await setup({ override: offline }).news.get({ tab: "forge", gameVersion: "1.21.1" });
  assert.equal(none.error, "offline");
  assert.equal(none.data, null);

  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "news-")), "cache.json");
  const clock = { t: 1000 };
  await setup({ cacheFile: file, clock }).news.get({ tab: "forge", gameVersion: "1.21.1" });
  const cached = setup({ cacheFile: file, clock, override: offline });
  const fresh = await cached.news.get({ tab: "forge", gameVersion: "1.21.1" });
  assert.equal(cached.calls.length, 0); // còn hạn: không gọi mạng, kể cả sau khi mở lại
  assert.equal(fresh.data.rows[0].value, "52.1.21");
  clock.t += 31 * 60 * 1000;
  const stale = await cached.news.get({ tab: "forge", gameVersion: "1.21.1" });
  assert.equal(stale.stale, true);
  assert.equal(stale.error, "offline");
});

test("concurrent requests share one fetch", async () => {
  const s = setup();
  await Promise.all([1, 2, 3].map(() => s.news.get({ tab: "forge", gameVersion: "1.21.1" })));
  assert.equal(s.calls.length, 2);
});

test("only official HTTPS hosts can be opened", () => {
  assert.ok(isAllowed("https://neoforged.net/news/"));
  for (const url of ["http://neoforged.net/", "https://evil.example/", "file:///etc/passwd", "https://neoforged.net.evil.example/", "javascript:alert(1)"]) {
    assert.ok(!isAllowed(url), url);
  }
  assert.equal(htmlToText("<p>a&#39;b</p>"), "a'b");
});
