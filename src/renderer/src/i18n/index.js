import vi from "./locales/vi.json";
import en from "./locales/en.json";
import zh from "./locales/zh.json";
import ja from "./locales/ja.json";
import ko from "./locales/ko.json";
import th from "./locales/th.json";
import id from "./locales/id.json";
import fr from "./locales/fr.json";
import de from "./locales/de.json";
import es from "./locales/es.json";
import pt from "./locales/pt.json";
import ru from "./locales/ru.json";

// Kiến trúc i18n tối giản: mỗi ngôn ngữ là 1 file JSON phẳng (key -> chuỗi).
// Thêm ngôn ngữ mới sau này chỉ cần thêm 1 file JSON + đăng ký vào LOCALES,
// không cần đổi code ở nơi khác.
const LOCALES = {
  vi,
  en,
  zh,
  ja,
  ko,
  th,
  id,
  fr,
  de,
  es,
  pt,
  ru,
};

const FALLBACK = "vi";

const LAUNCH = { noneOption: true, minimizeOption: true, closeOption: true };
const FALLBACKOPTION = "noneOption";

let currentLocale = "vi";
let currentLaunch = "noneOption";

export function setLocale(locale) {
  currentLocale = LOCALES[locale] ? locale : FALLBACK;
}

export function setLauncher(launch) {
  currentLaunch = LAUNCH[launch] ? launch : FALLBACKOPTION;
}

export function getLocale() {
  return currentLocale;
}

export function getLaunch() {
  return currentLaunch;
}

export function availableLocales() {
  return Object.keys(LOCALES);
}

/** Nhãn hiển thị của từng ngôn ngữ (dùng cho dropdown Settings) */
export const LOCALE_LABELS = {
  vi: "Tiếng Việt",
  en: "English",
  zh: "中文",
  ja: "日本語",
  ko: "한국어",
  th: "ไทย",
  id: "Bahasa Indonesia",
  fr: "Français",
  de: "Deutsch",
  es: "Español",
  pt: "Português",
  ru: "Русский",
};

// t('key', { name: 'X' }) — thay {name} trong chuỗi bằng giá trị tương ứng.
// Nếu thiếu key ở ngôn ngữ hiện tại, rơi về tiếng Việt rồi rơi về chính key
// (để không bao giờ hiện undefined ngoài UI).
export function t(key, vars) {
  const dict = LOCALES[currentLocale] || LOCALES[FALLBACK];
  let str = dict[key] ?? LOCALES[FALLBACK][key] ?? key;
  if (vars) {
    for (const [k, v] of Object.entries(vars)) {
      str = str.replaceAll(`{${k}}`, v);
    }
  }
  return str;
}

export default {
  t,
  setLocale,
  setLauncher,
  getLocale,
  getLaunch,
  availableLocales,
  LOCALE_LABELS,
};
