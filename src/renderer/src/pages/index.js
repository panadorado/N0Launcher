import renderHome from "./home.js";
import renderSettings from "./setting.js";
import renderVersions from "./version.js";
import renderLogin from "./login.js";
import { renderMods } from "./mods.js";
import renderAccount from "./account.js";

const pages = {
  home: renderHome,
  settings: renderSettings,
  versions: renderVersions,
  login: renderLogin,
  mods: renderMods,
  account: renderAccount,
};

export function getPages(pageName) {
  return pages[pageName];
}
