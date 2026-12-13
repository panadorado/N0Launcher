// Kiểm tra các nguồn chính thức bằng mạng thật:
//   node scripts/check-news.js [phiên bản Minecraft, mặc định 1.21.1]
const { createVersionNews } = require("../src/services/versionNews");
const { createFetchText } = require("../src/services/newsFetch");
const { Agent, interceptors } = require("undici");

const dispatcher = new Agent().compose(interceptors.redirect({ maxRedirections: 5 }));
const news = createVersionNews({ fetchText: createFetchText(() => dispatcher) });
const gameVersion = process.argv[2] || "1.21.1";

(async () => {
  let failed = false;
  for (const tab of ["vanilla", "forge", "neoforge", "fabric"]) {
    const { data, error } = await news.get({ tab, gameVersion });
    if (!data || data.partial) failed = true;
    console.log(`\n== ${tab} ${gameVersion}: ${error || (data.partial ? `thiếu changelog (${data.changelogError})` : "OK")}`);
    if (!data) continue;
    for (const row of data.rows) console.log(`  ${row.key}: ${row.value ?? "(không có)"}`);
    console.log(`  changelog: ${data.changelog ? data.changelog.title : "(không có)"}`);
    if (data.fabricApi) console.log(`  Fabric API: ${data.fabricApi.version ?? "(không có)"}`);
  }
  process.exit(failed ? 1 : 0);
})();
