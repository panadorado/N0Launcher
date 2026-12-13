// Phần parse zip/jar tốn CPU. Không phụ thuộc Electron để chạy được cả trong
// worker thread (metaWorker.js) lẫn tiến trình chính (khi worker lỗi).
const {
  readForgeMod,
  readFabricMod,
  readQuiltMod,
} = require("@xmcl/mod-parser");
const { readPackMetaAndIcon } = require("@xmcl/resourcepack");

async function readModMetadata(fullPath, loader) {
  const attempts =
    loader === "fabric"
      ? [readFabricMod, readQuiltMod]
      : loader === "forge" || loader === "neoforge"
        ? [readForgeMod, readFabricMod]
        : [readForgeMod, readFabricMod, readQuiltMod];

  for (const reader of attempts) {
    try {
      const meta = await reader(fullPath);
      const first = Array.isArray(meta) ? meta[0] : meta;
      if (!first) continue;
      return {
        modid: first.modid || first.id || null,
        name: first.name || first.modid || first.id || null,
        version: first.version || null,
        description:
          typeof first.description === "string" ? first.description : null,
      };
    } catch (e) {
      // thử reader tiếp theo
    }
  }
  return null;
}

async function readPack(fullPath) {
  const { metadata, icon } = await readPackMetaAndIcon(fullPath);
  const description =
    typeof metadata?.description === "string"
      ? metadata.description
      : metadata?.description
        ? JSON.stringify(metadata.description)
        : "";
  return { description, packFormat: metadata?.pack_format ?? null, icon };
}

module.exports = { readModMetadata, readPack };
