const fs = require("fs");
const path = require("path");
const { loadConfig } = require("../core/config");

// Tự động load tất cả file JSON trong thư mục locales
// Tên file (không có .json) = mã ngôn ngữ (vi, en, zh, ...)
const localesDir = path.join(__dirname, "locales");
const locales = {};

for (const file of fs.readdirSync(localesDir)) {
  if (!file.endsWith(".json")) continue;
  const code = file.slice(0, -5); // bỏ ".json"
  locales[code] = require(path.join(localesDir, file));
}

const FALLBACK = "vi";

function t(key, locale, vars) {
  const dict = locales[locale] || locales[FALLBACK];
  let str = dict[key] ?? locales[FALLBACK][key] ?? key;
  if (vars) {
    for (const [k, v] of Object.entries(vars)) {
      str = str.replaceAll(`{${k}}`, v);
    }
  }
  return str;
}

function currentLocale() {
  return loadConfig().locale || "vi";
}

/** Danh sách mã ngôn ngữ đang có (để UI dropdown dùng) */
function availableLocales() {
  return Object.keys(locales);
}

module.exports = { t, currentLocale, availableLocales, locales };
