// Import Font Awesome qua JS (thay vì <link> thô trong index.html) để Vite
// nhận diện đây là 1 CSS asset cần bundle, tự copy các file webfont
// (.woff2/.woff/.ttf) mà all.min.css tham chiếu tới, tránh mất icon sau khi
// build/đóng gói bằng electron-builder.
import "@fortawesome/fontawesome-free/css/all.min.css";
import { getPages } from "./pages/index.js";
import { renderProfileRow, renderEmptyState } from "./pages/version.js";
import {
  renderModsBody,
  renderModsToolbarLocked,
  setModsTab,
} from "./pages/mods.js";
import { renderAccount, renderSkinCardBody } from "./pages/account.js";
import { renderNotfound } from "./pages/notfound.js";
import {
  typeAccount,
  renderProfileBadges,
  renderVanillaPanel,
} from "./pages/home.js";
import auth from "./components/authUI.js";
import { escapeHtml } from "./utils/html.js";
import {
  getSkinAvatarDataUrl,
  getAccountAvatarFallbackUrl,
} from "./utils/avatar.js";
import { t, setLocale, setLauncher } from "./i18n/index.js";
import { version, description } from "../../../package.json";
import { activity, subscribe, log, updateTask, finishTask, dismissLast } from "./utils/activity.js";
import { initProgress, renderProgress } from "./utils/progressPanel.js";
import { mountNews } from "./pages/newsPanel.js";
import { initWindowControls } from "./utils/windowControls.js";
import { renderDownloadsBody } from "./pages/downloads.js";
import { formatLogs } from "./pages/console.js";

const {
  loginWithMicrosoftAccount,
  loginWithMicrosoftAuthentication,
  logoutMicrosoft,
  onMicrosoftDeviceCode,
  openMicrosoftLoginPage,
  loginOffline,
  loginWithElyBy,
  logoutElyby,
  launchGame,
  cancelInstall,
  loadConfig,
  saveConfig,
  getVersionList,
  addVersion,
  onLauncherProgress,
  selectFolder,
  listProfiles,
  createProfile,
  deleteProfile,
  openProfileFolder,
  getGameVersions,
  getLoaderVersions,
  checkJava,
  checkMirrors,
  listMods,
  setModEnabled,
  deleteMod,
  listResourcePacks,
  openModsFolder,
  openResourcePacksFolder,
  checkForUpdates,
  downloadUpdate,
  installUpdate,
  isPortableBuild,
  getAppVersion,
  onUpdateStatus,
  getSkinInfo,
  selectAndUploadSkin,
  getCachedSkinInfo,
  modrinth,
} = window.api;

let currentAccount = null;
let config = null;
let isLaunching = false;

// Cache skin (từ IPC skin:get) của CHÍNH tài khoản đang active — chỉ dùng để
// đồng bộ avatar ở nút Auth (sidebar) và item "active" trong dropdown chuyển
// tài khoản với avatar thật đang hiển thị ở trang Account, không fetch hộ
// cho các tài khoản khác trong danh sách (xem getAccountAvatarFallbackUrl).
// Luôn đối chiếu `currentAccountSkinDataUuid` với currentAccount.uuid trước
// khi dùng, để tránh dùng nhầm skin của tài khoản vừa chuyển đi.
let currentAccountSkinData = null;
let currentAccountSkinDataUuid = null;

// Cache skin (từ launcher_skins.json, KHÔNG gọi API mạng) cho các tài khoản
// KHÁC tài khoản đang active — dùng để dropdown chuyển tài khoản hiển thị
// đúng avatar thật của từng tài khoản thay vì luôn dùng ảnh mineskin.eu mặc
// định. Được nạp sẵn (best-effort, không chặn UI) qua preloadAccountSkinCache().
let accountSkinCache = {};

function cacheCurrentAccountSkinData(account, skinData) {
  currentAccountSkinData = skinData || null;
  currentAccountSkinDataUuid = account?.uuid || null;
  if (account?.uuid && skinData) accountSkinCache[account.uuid] = skinData;
}

function getCachedSkinDataFor(account) {
  if (!account) return null;
  if (account.uuid === currentAccountSkinDataUuid && currentAccountSkinData)
    return currentAccountSkinData;
  return accountSkinCache[account.uuid] || null;
}

// Nạp trước (không fetch mạng, chỉ đọc launcher_skins.json) thông tin skin
// đã lưu của MỌI tài khoản trong danh sách — trừ tài khoản đang active (đã
// có sẵn skin "tươi" từ getSkinInfo()). Chạy nền, không await ở nơi gọi, vẽ
// lại dropdown (nếu đang mở) khi xong.
async function preloadAccountSkinCache() {
  const list = Array.isArray(accounts) ? accounts : [];
  await Promise.all(
    list.map(async (acc) => {
      if (!acc?.uuid || acc.uuid === currentAccountSkinDataUuid) return;
      try {
        const cached = await getCachedSkinInfo(acc.uuid);
        if (cached) accountSkinCache[acc.uuid] = cached;
      } catch (e) {
        console.error("[preloadAccountSkinCache]", e);
      }
    }),
  );
  refreshAuthHeader(); // vẽ lại cả nút Auth và dropdown (nếu đang mở)
}

// Nâng cấp MỌI avatar <img data-skin-url="..."> hiện có trên trang (avatar
// tóm tắt trang Account, avatar tài khoản active ở nút Auth/dropdown...) từ
// ảnh mineskin.eu (đặt sẵn đồng bộ lúc render) sang avatar vẽ từ chính
// texture skin thật, một khi ảnh skin tải xong — vì getSkinAvatarDataUrl() là
// async nên không thể gán thẳng lúc render chuỗi HTML đồng bộ. Bỏ qua các
// <img> không có/không rõ data-skin-url (Offline/Ely.by chưa có skin thật,
// hoặc tài khoản khác trong danh sách chưa fetch skin) — giữ nguyên avatar
// mineskin.eu đang hiển thị.
function upgradeAvatarImages(root) {
  const scope = root || document;
  scope.querySelectorAll("img[data-skin-url]").forEach((img) => {
    const skinUrl = img.dataset.skinUrl;
    if (!skinUrl || img.dataset.skinUpgraded === skinUrl) return;
    getSkinAvatarDataUrl(skinUrl, 96)
      .then((dataUrl) => {
        if (img.dataset.skinUrl !== skinUrl) return;
        img.src = dataUrl;
        img.dataset.skinUpgraded = skinUrl;
      })
      .catch((e) => console.error("[upgradeAvatarImages]", e));
  });
}

// ---- Multi-account: danh sách tài khoản đã lưu + chuyển đổi nhanh ----
// `accounts` luôn đồng bộ với config.accounts, giữ ở biến riêng để render
// dropdown không phải đọc lại config nhiều lần.
let accounts = [];
let accountMenuOpen = false;

// Thêm/cập nhật 1 tài khoản vào danh sách đã lưu (khớp theo uuid) và đặt nó
// làm tài khoản đang active. Dùng chung cho MỌI luồng đăng nhập (MSA popup,
// MSA device code, Offline, Ely.by) — trước đây mỗi luồng tự ghi đè thẳng
// `config.lastAccount`, làm mất tài khoản đăng nhập trước đó khi đăng nhập
// thêm 1 tài khoản khác.
function upsertAccountAndActivate(account) {
  config.accounts = Array.isArray(config.accounts) ? config.accounts : [];
  const idx = config.accounts.findIndex((a) => a.uuid === account.uuid);
  if (idx >= 0) config.accounts[idx] = account;
  else config.accounts.push(account);
  config.activeAccountId = account.uuid;
  config.lastAccount = account; // tương thích ngược cho bản cũ hơn
  accounts = config.accounts;
  currentAccount = account;
  loadSkinForNewAccount(account);
}

async function loadSkinForNewAccount(account) {
  if (accountSkinCache[account.uuid]) return;
  try {
    const skinData = await getSkinInfo(account);
    if (!skinData) return;
    accountSkinCache[account.uuid] = skinData;
    refreshAuthHeader();
  } catch (e) {
    console.error("[loadSkinForNewAccount]", e);
  }
}

function closeAccountMenu() {
  accountMenuOpen = false;
  document.getElementById("account-menu")?.classList.remove("show");
  document.getElementById("account-switch-btn")?.classList.remove("open");
}

window.toggleAccountMenu = function (event) {
  event?.stopPropagation();
  accountMenuOpen = !accountMenuOpen;
  if (accountMenuOpen) {
    renderAccountMenu();
    document.getElementById("account-menu")?.classList.add("show");
    document.getElementById("account-switch-btn")?.classList.add("open");
  } else {
    closeAccountMenu();
  }
};

// Đóng dropdown khi bấm ra ngoài vùng #auth-header.
document.addEventListener("click", (event) => {
  if (!accountMenuOpen) return;
  const header = document.getElementById("auth-header");
  if (header && !header.contains(event.target)) closeAccountMenu();
});

function renderAccountMenu() {
  const menu = document.getElementById("account-menu");
  if (!menu) return;

  const list = Array.isArray(accounts) ? accounts : [];

  const itemsHtml = list.length
    ? list
        .map((acc) => {
          const isActive = currentAccount?.uuid === acc.uuid;
          // getCachedSkinDataFor() tự trả đúng data cho từng trường hợp:
          // tài khoản active dùng skin vừa fetch "tươi" (trang Account),
          // tài khoản khác dùng bản cache đã lưu trong launcher_skins.json
          // (đọc file, không gọi API) — cả 2 đều cho avatar thật thay vì
          // luôn rơi về mineskin.eu mặc định như trước đây.
          const skinDataForAcc = getCachedSkinDataFor(acc);
          const avatarUrl = getAccountAvatarFallbackUrl(
            acc,
            skinDataForAcc,
            40,
          );
          const avatarSkinUrl = skinDataForAcc?.skinUrl || "";

          return `
            <div class="account-menu-item ${isActive ? "active" : ""}">
              <button class="account-menu-avatar" onclick="window.switchAccountUI('${acc.uuid}')" title="${escapeHtml(acc.name)}">
                <img
                  src="${avatarUrl}"
                  data-skin-url="${escapeHtml(avatarSkinUrl)}"
                  alt="${escapeHtml(acc.name)}"
                />
              </button>
              <button class="account-menu-info" onclick="window.switchAccountUI('${acc.uuid}')">
                <div class="account-menu-name">${escapeHtml(acc.name)}</div>
                <div class="account-menu-type">${escapeHtml(typeAccount(acc.meta?.type))}</div>
              </button>
              ${isActive ? `<span class="account-menu-active-badge"><i class="fas fa-circle-check"></i></span>` : ""}
              <button class="account-menu-remove" onclick="window.removeAccountUI('${acc.uuid}', event)" title="${escapeHtml(t("account.menu.remove"))}">
                <i class="fas fa-xmark"></i>
              </button>
            </div>
          `;
        })
        .join("")
    : `<div class="account-menu-empty">${escapeHtml(t("account.menu.empty"))}</div>`;

  menu.innerHTML = `
    ${itemsHtml}
    <div class="account-menu-divider"></div>
    <button class="account-menu-add" onclick="window.addAnotherAccountUI()">
      <i class="fas fa-plus"></i> ${escapeHtml(t("account.menu.add"))}
    </button>
  `;

  upgradeAvatarImages(menu);
}

// Cập nhật hiển thị nút Auth (tên tài khoản/nút mũi tên) — tách riêng khỏi
// showPage() để có thể gọi lại độc lập sau khi switch/remove tài khoản mà
// không phải render lại toàn bộ nội dung trang.
function refreshAuthHeader() {
  const authBtn = document.querySelector("#auth-btn");
  const authIcon = document.querySelector("#auth-icon");
  const authText = document.querySelector("#auth-btn div");
  const switchBtn = document.getElementById("account-switch-btn");

  if (!authBtn || !authIcon || !authText) return;
  updateTopbarAccount();

  if (currentAccount) {
    try {
      authIcon.style.display = "none";
      authBtn.classList.remove("mode-login");
      authBtn.classList.add("mode-logout");
      // Avatar đồng bộ với dropdown chuyển tài khoản/trang Account: hiện
      // NGAY avatar mineskin.eu (offline/skin rỗng -> Steve, xem
      // getAccountAvatarFallbackUrl) rồi nâng cấp lên avatar vẽ từ texture
      // thật nếu đã có sẵn cache skin của tài khoản này (upgradeAvatarImages).
      const cachedSkin = getCachedSkinDataFor(currentAccount);
      const avatarUrl = getAccountAvatarFallbackUrl(
        currentAccount,
        cachedSkin,
        32,
      );
      authText.innerHTML = `
        <img src="${avatarUrl}" data-skin-url="${escapeHtml(cachedSkin?.skinUrl || "")}" alt="${escapeHtml(currentAccount.name)}" />
        <span>${escapeHtml(currentAccount.name)}</span></br>
        <small class="press-preview-skin">(skin)</small>
      `;
      authBtn.onclick = async () => showPage("account");
    } catch (error) {
      console.log(error?.message);
    }
  } else {
    authIcon.className = "fas fa-user";
    authIcon.style.display = "flex";
    authBtn.classList.remove("mode-logout");
    authBtn.classList.add("mode-login");
    authText.innerHTML = t("common.login");
    authBtn.onclick = () => showPage("login");
  }

  // Giả sử bạn có biến currentPage ở đâu đó
  const isAuthPage = ["login", "account"].includes(currentPageName);

  if (isAuthPage) authBtn.classList.add("active");
  else authBtn.classList.remove("active");

  // Nút mũi tên chỉ hiện khi có ít nhất 1 tài khoản đã lưu — kể cả khi chưa
  // đăng nhập (vd vừa "Đăng xuất" nhưng vẫn còn tài khoản khác trong danh
  // sách để chuyển nhanh sang, không cần đăng nhập lại từ đầu).
  if (switchBtn) {
    switchBtn.classList.toggle("show", (accounts?.length || 0) > 0);
  }

  if (accountMenuOpen) renderAccountMenu();
  upgradeAvatarImages(authBtn);
}

// Chuyển sang tài khoản đã lưu (không cần đăng nhập lại). LƯU Ý: với tài
// khoản Microsoft, access token có thể đã hết hạn nếu lâu không dùng —
// launcher vẫn thử dùng token đã lưu như hành vi cũ (config.lastAccount)
// lúc mở lại app; nếu launch thất bại do hết hạn, người dùng cần đăng nhập
// lại (msmc/prismarine-auth không hỗ trợ refresh token thụ động ở đây).
window.switchAccountUI = async function (uuid) {
  const target = (config.accounts || []).find((a) => a.uuid === uuid);
  if (!target) return;
  config.activeAccountId = uuid;
  config.lastAccount = target;
  currentAccount = target;
  await saveConfig(config);
  closeAccountMenu();
  refreshAuthHeader();
  await showPage(currentPageName);
};

// Xoá 1 tài khoản khỏi danh sách chuyển nhanh (không phải "đăng xuất" toàn
// bộ launcher — nếu tài khoản bị xoá đang là tài khoản active, tự động
// chuyển sang tài khoản còn lại đầu tiên, hoặc về trang đăng nhập nếu hết.
window.removeAccountUI = async function (uuid, event) {
  event?.stopPropagation();
  const target = (config.accounts || []).find((a) => a.uuid === uuid);
  if (!target) return;
  if (!(await confirmDelete(t("account.menu.confirmRemove", { name: target.name })))) return;

  if (target.meta?.type === "msa" && currentAccount?.uuid === uuid) {
    try {
      await logoutMicrosoft(uuid, target.meta?.provider);
    } catch (e) {
      console.error("[removeAccountUI]", e);
    }
  }

  if (target.meta?.type === "elyby" && currentAccount?.uuid === uuid) {
    try {
      await logoutElyby(uuid);
    } catch (e) {
      console.error("[removeAccountUI]", e);
    }
  }

  config.accounts = (config.accounts || []).filter((a) => a.uuid !== uuid);
  accounts = config.accounts;

  if (currentAccount?.uuid === uuid) {
    const next = config.accounts[0] || null;
    currentAccount = next;
    config.activeAccountId = next?.uuid || null;
    config.lastAccount = next;
  }

  await saveConfig(config);
  refreshAuthHeader();

  if (!currentAccount) {
    closeAccountMenu();
    await showPage("login");
  } else {
    if (accountMenuOpen) renderAccountMenu();
    await showPage(currentPageName);
  }
};

// "Thêm tài khoản khác": không đăng xuất tài khoản hiện tại, chỉ mở trang
// đăng nhập — sau khi đăng nhập thành công, upsertAccountAndActivate() sẽ
// tự thêm vào danh sách và chuyển active sang tài khoản mới.
window.addAnotherAccountUI = function () {
  closeAccountMenu();
  showPage("login");
};

let cancelRequestedByUser = false;

// ---- Đăng nhập Microsoft (device code) ----
let msaLoginInProgress = false;
let msaLoginAbandoned = false; // true khi người dùng bấm "Huỷ" trên modal
let currentMsaDeviceCode = null;

onMicrosoftDeviceCode((deviceCode) => {
  currentMsaDeviceCode = deviceCode;
  const codeEl = document.getElementById("msa-device-code");
  if (codeEl) codeEl.textContent = deviceCode.userCode || "------";
});

// ---- Kiểm tra & tải bản cập nhật ----
let latestUpdateInfo = null; // { version } — set khi có bản 'available'/'downloaded'

function setUpdateBanner({ title, desc, actionsHtml, percent }) {
  const banner = document.getElementById("update-banner");
  if (!banner) return;
  banner.classList.add("show");
  const titleEl = document.getElementById("update-banner-title");
  const descEl = document.getElementById("update-banner-desc");
  const actionsEl = document.getElementById("update-banner-actions");
  const progressWrap = document.getElementById("update-banner-progress-wrap");
  const progressFill = document.getElementById("update-banner-progress-fill");
  if (titleEl) titleEl.textContent = title || "";
  if (descEl) descEl.textContent = desc || "";
  if (actionsEl) actionsEl.innerHTML = actionsHtml || "";
  if (progressWrap)
    progressWrap.classList.toggle("show", percent !== undefined);
  if (progressFill && percent !== undefined)
    progressFill.style.width = Math.max(0, Math.min(100, percent)) + "%";
}

function setUpdateSettingsStatus(html) {
  const box = document.getElementById("update-status");
  if (box) box.innerHTML = html;
}

onUpdateStatus((status) => {
  if (status.status === "checking") {
    setUpdateSettingsStatus(t("update.checking"));
  } else if (status.status === "not-available") {
    setUpdateSettingsStatus(
      `<span class="status-success"><i class="fas fa-circle-check"></i> ${escapeHtml(t("update.upToDate"))}</span>`,
    );
  } else if (status.status === "available") {
    latestUpdateInfo = status;
    setUpdateSettingsStatus(
      `<span class="status-info"><i class="fas fa-circle-info"></i> ${escapeHtml(t("update.newVersionAvailable", { version: status.version }))}</span>`,
    );
    if (config?.updateCheck?.dismissedVersion === status.version) return; // đã "Để sau" cho đúng bản này
    setUpdateBanner({
      title: t("update.banner.newVersionTitle", { version: status.version }),
      desc: t("update.banner.confirmDownload"),
      actionsHtml: `
        <button onclick="window.downloadUpdateUI()" class="btn-update-primary">${escapeHtml(t("update.banner.updateNow"))}</button>
        <button onclick="window.dismissUpdateBanner(true)" class="btn-update-secondary">${escapeHtml(t("update.banner.later"))}</button>
      `,
    });
  } else if (status.status === "downloading") {
    setUpdateBanner({
      title: `${t("update.banner.downloading")}${latestUpdateInfo?.version ? " v" + latestUpdateInfo.version : ""}...`,
      desc: `${status.percent}%`,
      actionsHtml: "",
      percent: status.percent,
    });
    setUpdateSettingsStatus(
      `${t("update.banner.downloadingShort")} ${status.percent}%`,
    );
  } else if (status.status === "downloaded") {
    setUpdateBanner({
      title: t("update.banner.downloadedTitle"),
      desc: t("update.banner.downloadedDesc"),
      actionsHtml: `<button onclick="window.installUpdateUI()" class="btn-update-primary">${escapeHtml(t("update.banner.restartInstall"))}</button>`,
    });
    setUpdateSettingsStatus(
      `<span class="status-success"><i class="fas fa-circle-check"></i> ${escapeHtml(t("update.downloadedShort"))}</span>`,
    );
  } else if (status.status === "error") {
    console.error("[update]", status.message);
    log("ERROR", status.message);
    setUpdateSettingsStatus(
      `<span class="status-error"><i class="fas fa-circle-xmark"></i> ${escapeHtml(status.message)}</span>`,
    );
  }
});

window.checkForUpdatesUI = async function () {
  setUpdateSettingsStatus(t("update.checking"));
  try {
    const portable = await isPortableBuild();
    if (portable) {
      setUpdateSettingsStatus(
        `<span class="status-info"><i class="fas fa-circle-info"></i> ${escapeHtml(t("update.portableNotSupported"))}</span>`,
      );
      return;
    }
    const res = await checkForUpdates();
    if (!res.ok)
      setUpdateSettingsStatus(
        `<span class="status-error"><i class="fas fa-circle-xmark"></i> ${escapeHtml(res.error)}</span>`,
      );
  } catch (e) {
    setUpdateSettingsStatus(
      `<span class="status-error"><i class="fas fa-circle-xmark"></i> ${escapeHtml(e?.message)}</span>`,
    );
  }
};

window.downloadUpdateUI = async function () {
  setUpdateBanner({
    title: t("update.banner.preparingDownload"),
    desc: "",
    actionsHtml: "",
    percent: 0,
  });
  try {
    const res = await downloadUpdate();
    if (!res.ok) {
      setUpdateBanner({
        title: t("update.banner.downloadFailed"),
        desc: res.error,
        actionsHtml: `<button onclick="window.downloadUpdateUI()" class="btn-update-secondary">${escapeHtml(t("common.retry"))}</button>`,
      });
    }
  } catch (e) {
    setUpdateBanner({
      title: t("update.banner.downloadFailed"),
      desc: e?.message || "",
      actionsHtml: "",
    });
  }
};

window.installUpdateUI = async function () {
  await installUpdate();
};

// Đóng banner. `remember=true` (nút "Để sau") ghi nhớ phiên bản đã bỏ qua để
// không hỏi lại đúng bản đó ở lần mở kế tiếp — nhưng "Kiểm tra cập nhật" thủ
// công trong Cài đặt vẫn luôn hoạt động bất kể cờ này.
window.dismissUpdateBanner = async function (remember) {
  document.getElementById("update-banner")?.classList.remove("show");
  if (remember && latestUpdateInfo?.version) {
    config = await loadConfig();
    config.updateCheck = config.updateCheck || {};
    config.updateCheck.dismissedVersion = latestUpdateInfo.version;
    await saveConfig(config);
  }
};

// Cache trong bộ nhớ renderer, tránh gọi lại IPC mỗi lần gõ tìm kiếm/lọc.
let profilesCache = [];
let gameVersionsCache = null; // { release: [...], snapshot: [...] }
let activeLoaderTab = "vanilla";

// ---- Thanh tiến trình (giống launcher Minecraft) ----
// ---- Thanh tiến trình ----
function showProgress(label, percent) {
  const container = document.getElementById("progress-container");
  const labelEl = document.getElementById("progress-label");
  const percentEl = document.getElementById("progress-percent");
  const fillEl = document.getElementById("progress-fill");

  if (!container) return;

  container.classList.add("show");
  if (labelEl) labelEl.textContent = label;
  const clamped = Math.max(0, Math.min(100, percent ?? 0));
  if (percentEl) percentEl.textContent = clamped + "%";
  if (fillEl) {
    fillEl.style.width = clamped + "%";
    fillEl.parentElement?.setAttribute("aria-valuenow", String(clamped));
  }
}

function hideProgress() {
  const container = document.getElementById("progress-container");
  if (container) container.classList.remove("show");
}

function setPlayButtonMode(mode) {
  const btn = document.getElementById("play-main-btn");
  const icon = document.getElementById("play-btn-icon");
  const text = document.getElementById("play-btn-text");
  if (!btn) return;

  btn.disabled = false;

  if (mode === "cancel") {
    btn.onclick = () => window.cancelDownload();
    btn.classList.remove("mode-normal");
    btn.classList.add("mode-cancel");
    if (icon) icon.className = "fas fa-stop";
    if (text) text.textContent = t("common.stopDownload");
  } else {
    btn.onclick = () => window.startGame();
    btn.classList.remove("mode-cancel");
    btn.classList.add("mode-normal");
    if (icon) icon.className = "fas fa-play";
    if (text) text.textContent = t("common.start");
  }
}

// Lắng nghe tiến trình (giữ nguyên logic)
function reportRam({ ramMB, wantedMB, modCount, limited }) {
  const gb = (mb) => (mb / 1024).toFixed(mb % 1024 ? 1 : 0);
  log("INFO", t("ram.applied", { count: modCount, gb: gb(ramMB) }));
  if (!limited) return;
  const warning = t("ram.limited", { wanted: gb(wantedMB), gb: gb(ramMB) });
  log("WARN", warning);
  // Chỉ cảnh báo, không chặn: game vẫn tiếp tục khởi chạy phía sau hộp thoại.
  window.appDialog({ type: "info", title: "RAM", message: warning });
}

onLauncherProgress((data) => {
  if (data.phase === "ram") return reportRam(data);
  if (
    ["preparing", "installing", "downloading", "extracting"].includes(
      data.phase,
    )
  ) {
    showProgress(data.label, data.percent);
    setPlayButtonMode("cancel");
    updateTask(data.label, data.percent, data.phase, "launcher");
    setLauncherStatus("busy");
  } else if (data.phase === "launched") {
    finishTask("done", data.label);
    setLauncherStatus("running");
    showProgress(data.label, 100);
    setPlayButtonMode("normal");
    setTimeout(hideProgress, 1500);
  } else if (data.phase === "cancelled" || data.phase === "closed") {
    if (data.phase === "cancelled") finishTask("cancelled", data.label);
    else log("INFO", data.label);
    setLauncherStatus("ready");
    hideProgress();
    setPlayButtonMode("normal");
    isLaunching = false;
  }
});

function findLastProfile() {
  if (!config?.lastProfileId) return null;
  return profilesCache.find((p) => p.id === config.lastProfileId) || null;
}

// Chuyển trang
let currentPageName = "home";

// ---- Thanh trên cùng, trạng thái launcher, trang Tải xuống / Nhật ký ----
let launcherState = "ready";

const PAGE_TITLE_KEYS = {
  home: "nav.home",
  versions: "nav.versions",
  mods: "nav.mods",
  downloads: "nav.downloads",
  settings: "nav.settings",
  console: "nav.console",
  login: "login.title",
  account: "account.title",
};

function updateBreadcrumb() {
  const crumb = document.getElementById("crumb");
  if (crumb) crumb.textContent = t(PAGE_TITLE_KEYS[currentPageName] || "nav.home");
}

function updateTopbarAccount() {
  const button = document.getElementById("topbar-account");
  const name = document.getElementById("topbar-account-name");
  if (!button || !name) return;
  name.textContent = currentAccount?.name || t("common.login");
  button.onclick = () => showPage(currentAccount ? "account" : "login");
}

function setLauncherStatus(state) {
  launcherState = state;
  const box = document.getElementById("launcher-status");
  const text = document.getElementById("launcher-status-text");
  if (box) box.dataset.state = state;
  if (text) text.textContent = t(`status.${state}`);
}

function scrollConsoleToEnd() {
  const output = document.getElementById("console-output");
  if (output) output.scrollTop = output.scrollHeight;
}

let dismissTimer = null;
function refreshProgressViews() {
  renderProgress();
  clearTimeout(dismissTimer);
  if (activity.last?.status === "done") dismissTimer = setTimeout(dismissLast, 6000);
}
document.addEventListener("progress:changed", () => {
  const body = document.getElementById("downloads-body");
  if (body) body.innerHTML = renderDownloadsBody();
});

subscribe(() => {
  refreshProgressViews();
  if (currentPageName === "downloads") {
    const body = document.getElementById("downloads-body");
    if (body) body.innerHTML = renderDownloadsBody();
  } else if (currentPageName === "console") {
    const output = document.getElementById("console-output");
    if (!output) return;
    output.textContent = formatLogs() || t("console.empty");
    scrollConsoleToEnd();
  }
});

window.copyConsole = async function () {
  await navigator.clipboard.writeText(formatLogs());
};

window.clearConsole = function () {
  activity.logs.length = 0;
  document.getElementById("console-output").textContent = t("console.empty");
};

window.showPage = async function (page) {
  currentPageName = page;
  updateBreadcrumb();
  const authBtn = document.querySelector("#auth-btn");
  const navBtn = document.querySelectorAll(".nav-btn");
  navBtn.forEach((b) => b.classList.remove("active"));
  const activeBtn = Array.from(navBtn).find((btn) =>
    btn.getAttribute("onclick")?.includes(page),
  );
  if (activeBtn) {
    authBtn.classList.remove("active");
    activeBtn.classList.add("active");
  }

  const content = document.getElementById("content");
  const renderPage = getPages(page);

  if (!renderPage) {
    console.error(`Không tìm thấy trang: ${page}`);
    return;
  }

  closeAccountMenu();

  // Cập nhật nút Auth (tên tài khoản / nút chuyển tài khoản)
  refreshAuthHeader();

  switch (page) {
    case "home": {
      profilesCache = await listProfiles();
      // Cùng quy tắc chọn với startGame(): cấu hình gần nhất, nếu không có
      // thì cấu hình đầu tiên.
      const lastProfile = findLastProfile() || profilesCache[0] || null;

      // Vanilla: badges + nút Bắt đầu. Modded: thêm khối Mods & Resource Pack,
      // dropdown bị khoá (muốn đổi cấu hình thì qua trang "Phiên bản").
      let profileSectionHtml = "";
      if (lastProfile?.loader === "vanilla") {
        profileSectionHtml = renderVanillaPanel(lastProfile);
      } else if (lastProfile) {
        profileSectionHtml = renderModsToolbarLocked(
          lastProfile,
          renderModsLoading(),
          renderProfileBadges(lastProfile),
        );
      }

      content.innerHTML = await renderPage(currentAccount, profileSectionHtml, {
        profile: lastProfile,
        ramMB: config?.autoRecommendRam
          ? (await window.api.recommendRam(lastProfile?.id))?.ramMB
          : config?.memory?.max,
      });
      if (lastProfile?.loader === "vanilla") mountNews(lastProfile);
      // Quay lại trang chủ giữa lúc đang tải: giữ nút ở chế độ "Dừng tải".
      if (isLaunching) setPlayButtonMode("cancel");
      if (lastProfile && lastProfile.loader !== "vanilla")
        reloadModsBody(lastProfile.id); // không await: trang hiện ngay
      break;
    }
    case "versions": {
      content.innerHTML = await renderPage();
      await window.refreshProfilesList();
      break;
    }
    case "settings": {
      profilesCache = profilesCache.length
        ? profilesCache
        : await listProfiles();
      content.innerHTML = await renderPage(config, findLastProfile());
      const versionLabel = document.getElementById("app-version-label");
      if (versionLabel) versionLabel.textContent = await getAppVersion();
      break;
    }
    case "downloads":
    case "console": {
      content.innerHTML = renderPage();
      scrollConsoleToEnd();
      break;
    }
    case "login": {
      content.innerHTML = await renderPage(currentAccount, auth);
      break;
    }
    case "mods": {
      profilesCache = profilesCache.length
        ? profilesCache
        : await listProfiles();
      const modded = profilesCache.filter((p) => p.loader !== "vanilla");
      const preferredId =
        config?.lastProfileId &&
        modded.some((p) => p.id === config.lastProfileId)
          ? config.lastProfileId
          : modded[0]?.id || null;
      content.innerHTML = renderPage(
        profilesCache,
        preferredId,
        preferredId ? renderModsLoading() : "",
      );
      if (preferredId) reloadModsBody(preferredId);
      break;
    }
    case "account": {
      // Lấy sẵn thông tin skin qua IPC (skin:get) trước khi render — cùng
      // pattern với "mods" ở trên (renderModsBody nhận sẵn mods/packs thay
      // vì tự gọi IPC bên trong module render thuần).
      let skinData = null;
      const account = currentAccount;
      // true nếu người dùng đã đổi tài khoản/trang trong lúc đang chờ
      const isStale = () =>
        currentPageName !== "account" || currentAccount?.uuid !== account?.uuid;
      if (account) {
        try {
          const refreshed = await window.api.refreshAccount(account);
          if (isStale()) return;
          upsertAccountAndActivate(refreshed);
          await saveConfig(config);
          skinData = await getSkinInfo(refreshed);
        } catch (e) {
          console.error("[showPage:account] getSkinInfo", e);
        }
        if (isStale()) return;
      }
      cacheCurrentAccountSkinData(currentAccount, skinData);
      content.innerHTML = renderAccount(currentAccount, skinData);
      window.initSkinPreview?.();
      window.initAccountAvatar?.();
      // Đồng bộ avatar vừa fetch được sang nút Auth/dropdown chuyển tài
      // khoản (đang hiển thị avatar fallback trước đó).
      refreshAuthHeader();
      break;
    }
    default: {
      content.innerHTML = renderNotfound;
      break;
    }
  }
  renderProgress();
};

/** */
// Dialog dùng chung thay cho alert()/confirm() mặc định của trình duyệt —
// trả về Promise<boolean> giống confirm() (true = bấm OK/Xác nhận).
// type: 'error' | 'success' | 'info' | 'confirm'

let _dialogResolve = null;

// Bỏ phần Electron tự thêm ("Error invoking remote method ...", "Error: ").
function cleanError(value) {
  return String(value?.message ?? value ?? "")
    .replace(/Error invoking remote method '[^']*':\s*/g, "")
    .replace(/^(Error:\s*)+/g, "")
    .trim()
    .replace(/^:\s*/, "");
}

const confirmDelete = (message) =>
  window.appDialog({
    type: "confirm",
    title: t("dialog.deleteTitle"),
    message,
    confirmText: t("dialog.delete"),
    danger: true,
  });

const DIALOG_ICONS = {
  error: "fa-circle-exclamation",
  success: "fa-circle-check",
  info: "fa-circle-info",
  confirm: "fa-triangle-exclamation",
};

window.appDialog = function ({
  title,
  message,
  type = "info",
  confirmText = "OK",
  cancelText,
  danger = false,
} = {}) {
  const modal = document.getElementById("app-dialog-modal");
  const iconBox = document.getElementById("app-dialog-icon");
  const iconI = document.getElementById("app-dialog-icon-i");
  const titleEl = document.getElementById("app-dialog-title");
  const msgEl = document.getElementById("app-dialog-message");
  const cancelBtn = document.getElementById("app-dialog-cancel-btn");
  const confirmBtn = document.getElementById("app-dialog-confirm-btn");
  if (!modal) return Promise.resolve(false);

  iconBox.className = `app-dialog-icon app-dialog-icon--${type}`;
  iconI.className = `fas ${DIALOG_ICONS[type] || DIALOG_ICONS.info}`;
  titleEl.textContent =
    title ||
    (type === "error" ? t("dialog.errorTitle") : t("dialog.infoTitle"));
  msgEl.textContent = cleanError(message);

  // Chỉ hiện nút Huỷ khi thực sự là hộp thoại xác nhận (confirm)
  cancelBtn.style.display = type === "confirm" ? "" : "none";
  confirmBtn.textContent = confirmText;
  cancelBtn.textContent = cancelText || t("common.cancel");
  confirmBtn.classList.toggle("btn-dialog-confirm--danger", danger);

  // Hộp thoại trước đang chờ thì coi như bị huỷ, tránh treo lời gọi cũ.
  _dialogResolve?.(false);
  modal.classList.add("show");
  // Hành động xoá: đặt sẵn con trỏ vào Huỷ để Enter không xoá nhầm.
  (danger ? cancelBtn : confirmBtn).focus();

  return new Promise((resolve) => {
    _dialogResolve = resolve;
  });
};

window.closeAppDialog = function (result) {
  document.getElementById("app-dialog-modal")?.classList.remove("show");
  if (_dialogResolve) {
    _dialogResolve(result);
    _dialogResolve = null;
  }
};

document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && _dialogResolve) window.closeAppDialog(false);
});

/*******************************/

window.showDialog = function (rawMessage) {
  if (!rawMessage) return t("common.unknownError");

  let msg =
    typeof rawMessage === "string"
      ? rawMessage
      : (rawMessage.message ?? String(rawMessage));

  // Bỏ phần "Error invoking remote method 'xxx': " (Electron tự thêm vào)
  msg = msg.replace(/Error invoking remote method '[^']*':\s*/g, "");

  // Bỏ các tiền tố "Error: " lặp lại nhiều lớp (Error: Error: Error: ...)
  msg = msg.replace(/^(Error:\s*)+/g, "");

  // Phòng trường hợp còn sót dấu ":" hoặc khoảng trắng thừa ở đầu/cuối
  msg = msg.trim().replace(/^:\s*/, "");

  const errorBox = document.getElementById("login-error");
  const errorText = document.getElementById("login-error-text");
  if (!errorBox || !errorText) return;

  errorText.textContent = msg;

  // Hiện lỗi
  errorBox.classList.add("show");

  // Re-trigger shake animation mỗi lần có lỗi mới
  errorBox.classList.remove("shake");
  void errorBox.offsetWidth; // force reflow
  errorBox.classList.add("shake");
};

// Hàm đóng lỗi (nếu chưa có)
window.dismissLoginError = function () {
  const errorBox = document.getElementById("login-error");
  if (errorBox) errorBox.classList.remove("show");
};

// ===================== Cấu hình (Profiles) =====================

// Lọc + sắp xếp + render lại danh sách cấu hình theo trạng thái các control
// (ô tìm kiếm, dropdown sắp xếp, 3 checkbox lọc Phát hành/Bản thử nghiệm/Đã
// sửa đổi) — tương tự bộ lọc trong ảnh mẫu.
window.refreshProfilesList = async function () {
  const listEl = document.getElementById("profiles-list");
  if (!listEl) return;

  profilesCache = await listProfiles();

  const search = (document.getElementById("profile-search")?.value || "")
    .toLowerCase()
    .trim();
  const sortBy = document.getElementById("profile-sort")?.value || "name";
  const showRelease =
    document.getElementById("filter-release")?.checked ?? true;
  const showSnapshot =
    document.getElementById("filter-snapshot")?.checked ?? true;
  const showModified =
    document.getElementById("filter-modified")?.checked ?? true;

  let filtered = profilesCache.filter((p) => {
    if (p.versionType === "release" && !showRelease) return false;
    if (p.versionType === "snapshot" && !showSnapshot) return false;
    if (p.versionType === "modified" && !showModified) return false;
    if (search) {
      const haystack =
        `${p.name} ${p.gameVersion} ${p.loader} ${p.loaderVersion || ""}`.toLowerCase();
      if (!haystack.includes(search)) return false;
    }
    return true;
  });

  filtered.sort((a, b) => {
    if (sortBy === "version")
      return (a.gameVersion || "").localeCompare(
        b.gameVersion || "",
        undefined,
        { numeric: true },
      );
    if (sortBy === "created") return (b.createdAt || 0) - (a.createdAt || 0);
    return (a.name || "").localeCompare(b.name || "");
  });

  listEl.innerHTML = filtered.length
    ? filtered.map(renderProfileRow).join("")
    : renderEmptyState();
};

window.toggleProfileMenu = function (id) {
  // Đóng tất cả menu khác (và bỏ class menu-open ở hàng chứa nó)
  document.querySelectorAll('[id^="menu-"]').forEach((el) => {
    if (el.id !== `menu-${id}`) {
      el.classList.remove("show");
      el.closest(".profile-row")?.classList.remove("menu-open");
    }
  });

  // Bật/tắt menu hiện tại
  const menuEl = document.getElementById(`menu-${id}`);
  const isShowing = menuEl?.classList.toggle("show");
  // FIX lỗi dropdown "..." bị chìm dưới hàng kế tiếp: mỗi .profile-row có
  // backdrop-filter nên tự tạo stacking context riêng, khiến z-index của
  // dropdown không "thoát" ra ngoài hàng chứa nó để đè lên hàng bên dưới.
  // CSS đã xử lý qua :has(), nhưng thêm class ở đây làm fallback cho các
  // bản Electron/Chromium cũ chưa hỗ trợ :has().
  menuEl?.closest(".profile-row")?.classList.toggle("menu-open", !!isShowing);
};

window.deleteProfileUI = async function (version, id) {
  if (!(await confirmDelete(t("dialog.deleteProfile", { name: version })))) return;
  await deleteProfile(id);
  // Đồng bộ lại bản sao config trong renderer (main process vừa tự sửa file
  // config khi xoá cấu hình) để các lần saveConfig(config) sau này (đổi
  // phiên bản, lưu settings...) không lưu đè bằng danh sách cũ.
  config = await loadConfig();
  await window.refreshProfilesList();
};

window.openProfileFolderUI = async function (id) {
  await openProfileFolder(id);
};

// ===================== Modal "Cấu hình mới" =====================

window.openNewProfileModal = function () {
  document.getElementById("new-profile-modal")?.classList.add("show");
  window.switchProfileTab("vanilla");
};

window.closeNewProfileModal = function () {
  document.getElementById("new-profile-modal")?.classList.remove("show");

  const err = document.getElementById("new-profile-error");
  if (err) err.classList.remove("show");

  const nameInput = document.getElementById("new-profile-name");
  if (nameInput) nameInput.value = "";
};

window.switchProfileTab = function (loader) {
  activeLoaderTab = loader;

  // Ẩn tất cả panel
  document.querySelectorAll(".loader-panel").forEach((el) => {
    el.classList.remove("show");
  });
  // Hiện panel đang chọn
  document.getElementById(`panel-${loader}`)?.classList.add("show");

  // Cập nhật trạng thái tab
  document.querySelectorAll(".profile-tab-btn").forEach((btn) => {
    const isActive = btn.dataset.tab === loader;
    btn.classList.toggle("active", isActive);
  });

  // Tải danh sách version
  if (loader === "vanilla") window.reloadVanillaVersions();
  if (loader === "forge") window.ensureForgeMcOptions();
  if (loader === "neoforge") window.ensureNeoForgeMcOptions();
  if (loader === "fabric") window.ensureFabricMcOptions();
};

let gameVersionsPromise = null;

function ensureGameVersionsLoaded() {
  gameVersionsPromise ||= getGameVersions()
    .then((all) => {
      gameVersionsCache = {
        release: all.filter((v) => v.type === "release").map((v) => v.id),
        snapshot: all.filter((v) => v.type === "snapshot").map((v) => v.id),
      };
      return gameVersionsCache;
    })
    .catch((e) => {
      gameVersionsPromise = null; // cho phép thử lại lần sau
      throw e;
    });
  return gameVersionsPromise;
}

window.reloadVanillaVersions = async function () {
  const select = document.getElementById("vanilla-version-select");
  if (!select) return;
  select.innerHTML = `<option>${t("profileModal.loading")}</option>`;

  let versions;
  try {
    versions = await ensureGameVersionsLoaded();
  } catch (e) {
    console.error("[reloadVanillaVersions]", e);
    select.innerHTML = `<option value="">${t("profileModal.noMatchingVersion")}</option>`;
    showNewProfileError(e?.message || t("profileModal.unknownReason"));
    return;
  }
  const showRelease =
    document.getElementById("vanilla-show-release")?.checked ?? true;
  const showSnapshot =
    document.getElementById("vanilla-show-snapshot")?.checked ?? false;

  const ids = [
    ...(showRelease ? versions.release : []),
    ...(showSnapshot ? versions.snapshot : []),
  ];

  select.innerHTML = ids.length
    ? ids.map((id) => `<option value="${id}">${id}</option>`).join("")
    : `<option value="">${t("profileModal.noMatchingVersion")}</option>`;
};

window.ensureForgeMcOptions = async function () {
  const select = document.getElementById("forge-mc-select");
  if (!select || select.dataset.loaded) return;
  const versions = await ensureGameVersionsLoaded();
  select.innerHTML = versions.release
    .map((id) => `<option value="${id}">${id}</option>`)
    .join("");
  select.dataset.loaded = "1";
  window.reloadForgeBuilds();
};

window.reloadForgeBuilds = async function () {
  const mcSelect = document.getElementById("forge-mc-select");
  const buildSelect = document.getElementById("forge-build-select");
  if (!mcSelect || !buildSelect || !mcSelect.value) return;
  buildSelect.innerHTML = `<option>${t("profileModal.loadingLoaderList", { loader: "Forge" })}</option>`;
  try {
    const builds = await getLoaderVersions("forge", mcSelect.value);
    buildSelect.innerHTML = builds.length
      ? builds
          .map(
            (b) =>
              `<option value="${b.version}">${b.version}${b.type === "recommended" ? ` (${t("profileModal.recommended")})` : b.type === "latest" ? ` (${t("profileModal.latest")})` : ""}</option>`,
          )
          .join("")
      : `<option value="">${t("profileModal.noLoaderBuild", { loader: "Forge" })}</option>`;
  } catch (e) {
    console.error("[reloadForgeBuilds]", e);
    buildSelect.innerHTML = `<option value="">${t("profileModal.loadingLoaderListError", { loader: "Forge", error: e?.message || t("profileModal.unknownReason") })}</option>`;
  }
};

window.ensureNeoForgeMcOptions = async function () {
  const select = document.getElementById("neoforge-mc-select");
  if (!select || select.dataset.loaded) return;
  const versions = await ensureGameVersionsLoaded();
  select.innerHTML = versions.release
    .map((id) => `<option value="${id}">${id}</option>`)
    .join("");
  select.dataset.loaded = "1";
  window.reloadNeoForgeBuilds();
};

window.reloadNeoForgeBuilds = async function () {
  const mcSelect = document.getElementById("neoforge-mc-select");
  const buildSelect = document.getElementById("neoforge-build-select");
  if (!mcSelect || !buildSelect || !mcSelect.value) return;
  buildSelect.innerHTML = `<option>${t("profileModal.loadingLoaderList", { loader: "NeoForge" })}</option>`;
  try {
    const builds = await getLoaderVersions("neoforge", mcSelect.value);
    buildSelect.innerHTML = builds.length
      ? builds
          .map((b) => `<option value="${b.version}">${b.version}</option>`)
          .join("")
      : `<option value="">${t("profileModal.noLoaderBuild", { loader: "NeoForge" })}</option>`;
  } catch (e) {
    console.error("[reloadNeoForgeBuilds]", e);
    buildSelect.innerHTML = `<option value="">${t("profileModal.loadingLoaderListError", { loader: "NeoForge", error: e?.message || t("profileModal.unknownReason") })}</option>`;
  }
};

window.ensureFabricMcOptions = async function () {
  const select = document.getElementById("fabric-mc-select");
  if (!select || select.dataset.loaded) return;
  const versions = await ensureGameVersionsLoaded();
  select.innerHTML = versions.release
    .map((id) => `<option value="${id}">${id}</option>`)
    .join("");
  select.dataset.loaded = "1";
  window.reloadFabricBuilds();
};

window.reloadFabricBuilds = async function () {
  const mcSelect = document.getElementById("fabric-mc-select");
  const buildSelect = document.getElementById("fabric-build-select");
  if (!mcSelect || !buildSelect || !mcSelect.value) return;
  buildSelect.innerHTML = `<option>${t("profileModal.loadingLoaderList", { loader: "Fabric" })}</option>`;
  try {
    const builds = await getLoaderVersions("fabric", mcSelect.value);
    buildSelect.innerHTML = builds.length
      ? builds
          .map(
            (b) =>
              `<option value="${b.version}">${b.version}${b.stable ? "" : " (beta)"}</option>`,
          )
          .join("")
      : `<option value="">${t("profileModal.noLoaderBuild", { loader: "Fabric" })}</option>`;
  } catch (e) {
    console.error("[reloadFabricBuilds]", e);
    buildSelect.innerHTML = `<option value="">${t("profileModal.loadingLoaderListError", { loader: "Fabric", error: e?.message || t("profileModal.unknownReason") })}</option>`;
  }
};

function showNewProfileError(message) {
  const err = document.getElementById("new-profile-error");
  if (!err) return;
  err.querySelector("span").textContent = message;
  err.classList.add("show");
}

window.submitNewProfile = async function () {
  const name =
    document.getElementById("new-profile-name")?.value?.trim() || null;
  const loader = activeLoaderTab;

  let gameVersion, loaderVersion, versionType;

  if (loader === "vanilla") {
    const select = document.getElementById("vanilla-version-select");
    gameVersion = select?.value;
    const versions = gameVersionsCache;
    versionType = versions?.snapshot?.includes(gameVersion)
      ? "snapshot"
      : "release";
    loaderVersion = null;
  } else {
    const mcSelect = document.getElementById(`${loader}-mc-select`);
    const buildSelect = document.getElementById(`${loader}-build-select`);
    gameVersion = mcSelect?.value;
    loaderVersion = buildSelect?.value;
    versionType = "modified";
  }

  if (!gameVersion)
    return showNewProfileError(t("profileModal.selectMcVersionFirst"));
  if (loader !== "vanilla" && !loaderVersion)
    return showNewProfileError(
      t("profileModal.selectLoaderVersion", { loader }),
    );

  try {
    await createProfile({
      name,
      loader,
      gameVersion,
      loaderVersion,
      versionType,
    });
    await addVersion({
      id: gameVersion,
      name: gameVersion,
      type: versionType,
      label: loaderVersion,
      color: "blue",
      features: [],
    });

    // Đồng bộ lại bản sao config trong renderer — cấu hình vừa tạo được main
    // process ghi thẳng vào file config (xem src/main/ipc.js), nên nếu không
    // nạp lại ở đây, biến `config` cục bộ sẽ thiếu cấu hình mới này và có thể
    // ghi đè/xoá mất nó ở lần saveConfig(config) tiếp theo (đổi phiên bản,
    // lưu settings...).
    config = await loadConfig();

    window.closeNewProfileModal();
    await window.refreshProfilesList();
  } catch (e) {
    showNewProfileError(e?.message || t("profileModal.createFailed"));
  }
};

// ===================== Khởi chạy game theo Cấu hình =====================

async function launchProfile(profileId) {
  if (!currentAccount) {
    showPage("login");
    return;
  }

  config = await loadConfig();
  config.lastProfileId = profileId;
  await saveConfig(config);
  showPage("home");
}

// Bấm "Chơi" trên 1 dòng cấu hình cụ thể (trang Phiên bản)
window.playProfile = async function (profileId) {
  await launchProfile(profileId);
};

// Nút "Bắt đầu" ở trang chủ / sidebar: chơi cấu hình gần nhất, hoặc cấu hình
// đầu tiên nếu chưa từng chơi, hoặc mở trang "Phiên bản" nếu chưa có cấu hình nào.
window.startGame = async function () {
  if (isLaunching) return;
  if (!currentAccount) {
    showPage("login");
    return;
  }
  profilesCache = profilesCache.length ? profilesCache : await listProfiles();
  const profileId = config.lastProfileId || profilesCache[0]?.id;
  if (!profileId) {
    showPage("versions");
    return;
  }

  isLaunching = true;
  cancelRequestedByUser = false;
  setPlayButtonMode("cancel");
  showProgress(t("launch.checkingSession"), 0);
  dismissLast();
  updateTask(t("launch.checkingSession"), null, "preparing", "launcher", {
    profileId,
    instanceName: profilesCache.find((p) => p.id === profileId)?.name || "",
  });

  // Kiểm tra + làm mới token trước khi chơi. Nếu hết hạn hẳn (refresh token
  // cũng chết) thì bắt về trang login thay vì để launchGame() ném lỗi khó hiểu
  // giữa chừng khi đang tải/launch.
  try {
    currentAccount = await window.api.refreshAccount(currentAccount);
    upsertAccountAndActivate(currentAccount);
    await saveConfig(config);
  } catch (e) {
    // console.error("[startGame] Refresh token thất bại:", e);
    finishTask("error", undefined, String(e?.message || e));
    hideProgress();
    setPlayButtonMode("normal");
    isLaunching = false;
    await window.appDialog({ type: "error", message: t("launch.sessionExpired", { message: cleanError(e) }) });
    showPage("login");
    return;
  }

  showProgress(t("launch.preparingLaunch"), 0);
  try {
    // Thanh tiến trình sẽ được ẩn khi nhận sự kiện 'launched'/'closed' ở trên
    await launchGame(currentAccount, profileId);
  } catch (e) {
    console.error(e);
    if (activity.current?.source === "launcher")
      finishTask(cancelRequestedByUser ? "cancelled" : "error", undefined, cancelRequestedByUser ? "" : String(e?.message || e));
    setLauncherStatus("ready");
    hideProgress();
    setPlayButtonMode("normal");
    if (!cancelRequestedByUser) {
      window.appDialog({
        type: "error",
        title: t("launch.cannotLaunch"),
        message: e,
      });
    }
  } finally {
    isLaunching = false;
  }
};

// Nút "Dừng tải" (chính là nút "Bắt đầu" đổi chế độ trong lúc đang tải/cài
// đặt) — gọi xuống main process để huỷ tác vụ tải đang chạy (xem
// cancelInstall() ở src/core/installer.js).
window.cancelDownload = async function () {
  cancelRequestedByUser = true;
  const btn = document.getElementById("play-main-btn");
  // Khoá tạm nút trong lúc chờ xác nhận huỷ, tránh bấm dồn dập — startGame()
  // ở trên sẽ tự mở khoá lại (setPlayButtonMode('normal')) khi promise
  // launchGame() thực sự kết thúc (bị huỷ).
  if (btn) btn.disabled = true;
  try {
    await cancelInstall();
  } catch (e) {
    console.error("[cancelDownload]", e);
  }
};

// ---- Cài đặt: tự lưu khi người dùng thao tác ----
const AUTOSAVE_IDS = [
  "ram-max",
  "auto-ram-recommend",
  "use-mirror",
  "proxy-url",
  "update-check-startup",
];
let settingsSaveChain = Promise.resolve(); // ghi lần lượt, không chồng nhau
let settingsToastTimer = null;
let proxyTimer = null;

// null = đang nhập dở/không hợp lệ -> giữ giá trị proxy đã lưu.
function parseProxy(value) {
  const proxy = value.trim();
  if (!proxy) return "";
  try {
    const url = new URL(proxy);
    return /^https?:$/.test(url.protocol) && url.hostname ? proxy : null;
  } catch {
    return null;
  }
}

function showSettingsSaved() {
  const toast = document.getElementById("settings-toast");
  if (!toast) return;
  toast.classList.add("show");
  clearTimeout(settingsToastTimer);
  settingsToastTimer = setTimeout(() => toast.classList.remove("show"), 2000);
}

window.saveSettings = function () {
  const el = (id) => document.getElementById(id);
  if (!el("root-path")) return settingsSaveChain; // đã rời trang Cài đặt

  // Đọc giá trị NGAY, vì trang có thể bị thay trong lúc đang chờ IPC.
  const values = {
    root: el("root-path").value,
    ramMax: parseInt(el("ram-max").value, 10),
    autoRam: el("auto-ram-recommend")?.checked ?? false,
    useMirror: el("use-mirror")?.checked ?? true,
    proxy: parseProxy(el("proxy-url")?.value || ""),
    checkOnStartup: el("update-check-startup")?.checked ?? true,
  };

  settingsSaveChain = settingsSaveChain
    .then(async () => {
      config = await loadConfig();
      config.root = values.root;
      // Đang bật tự đề xuất RAM thì giữ nguyên mức người dùng đã chọn tay.
      if (!values.autoRam) config.memory.max = values.ramMax;
      config.autoRecommendRam = values.autoRam;
      config.network = config.network || {};
      config.network.useMirror = values.useMirror;
      if (values.proxy !== null) config.network.proxy = values.proxy;
      config.updateCheck = config.updateCheck || {};
      config.updateCheck.checkOnStartup = values.checkOnStartup;
      if ((await saveConfig(config)) === false)
        throw new Error(t("common.unknownError"));
      showSettingsSaved();
    })
    .catch((e) => {
      console.error("[saveSettings]", e);
      window.appDialog({ type: "error", message: e?.message || String(e) });
    });
  return settingsSaveChain;
};

document.addEventListener("change", (event) => {
  const input = event.target;
  if (!AUTOSAVE_IDS.includes(input.id)) return;
  if (input.id === "proxy-url") {
    clearTimeout(proxyTimer);
    input.setCustomValidity(
      parseProxy(input.value) === null
        ? t("settings.network.proxyInvalid")
        : "",
    );
    input.reportValidity();
  }
  window.saveSettings();
});

// Proxy: lưu sau khi ngừng gõ, phòng trường hợp đóng app khi chưa rời ô.
document.addEventListener("input", (event) => {
  if (event.target.id !== "proxy-url") return;
  event.target.setCustomValidity("");
  clearTimeout(proxyTimer);
  proxyTimer = setTimeout(() => window.saveSettings(), 800);
});

window.toggleAutoRam = async function () {
  const checkbox = document.getElementById("auto-ram-recommend");
  const slider = document.getElementById("ram-max");
  const display = document.getElementById("ram-display");
  if (!checkbox || !slider) return;

  slider.disabled = checkbox.checked;
  slider.classList.toggle("opacity-50", checkbox.checked);
  slider.classList.toggle("cursor-not-allowed", checkbox.checked);

  if (checkbox.checked) {
    // Tính đề xuất theo đúng cấu hình đang chọn gần nhất, giống nhãn mô tả
    // ngay bên cạnh checkbox ("... theo phiên bản đang chọn").
    const recommended = (await window.api.recommendRam(findLastProfile()?.id))?.ramMB;
    if (!recommended || !checkbox.checked) return;
    slider.value = recommended;
    if (display) display.textContent = recommended + " MB";
  }
};

// Cùng loại lỗi với toggleAutoRam ở trên: nút "Kiểm tra Java" gọi
// window.checkJavaStatus() nhưng hàm này cũng chưa từng được định nghĩa.
window.checkJavaStatus = async function () {
  const box = document.getElementById("java-status");
  if (!box) return;
  box.textContent = t("settings.java.checking");
  try {
    const profileId = findLastProfile()?.id;
    const result = await checkJava(profileId);
    if (!result.installed) {
      box.innerHTML = `<span class="status-info"><i class="fas fa-circle-info"></i> ${t("settings.java.notFound", { extra: result.requiredMajor ? ` ${result.requiredMajor}+` : "" })}</span>`;
    } else if (result.compatible) {
      box.innerHTML = `<span class="status-success"><i class="fas fa-circle-check"></i> ${t("settings.java.compatible", { major: result.installedMajor, extra: result.requiredMajor ? ` (${t("settings.java.requiredFor", { required: result.requiredMajor, version: result.gameVersion })})` : "" })}</span>`;
    } else {
      box.innerHTML = `<span class="status-info"><i class="fas fa-circle-info"></i> ${t("settings.java.incompatible", { installed: result.installedMajor, version: result.gameVersion, required: result.requiredMajor })}</span>`;
    }
  } catch (e) {
    box.innerHTML = `<span class="status-error"><i class="fas fa-circle-xmark"></i> ${t("settings.java.checkFailed", { error: e?.message || t("profileModal.unknownReason") })}</span>`;
  }
};

// TÍNH NĂNG MỚI: nút "Kiểm tra kết nối mirror" ở Settings — ping thử nguồn
// Mojang chính thức + mirror dự phòng (BMCLAPI), hiển thị trạng thái/độ trễ
// từng nguồn để người dùng biết trước host nào đang chậm/không kết nối
// được, thay vì phải đợi tải thất bại giữa chừng mới biết.
window.checkMirrorsStatus = async function () {
  const box = document.getElementById("mirror-status");
  if (!box) return;
  box.textContent = t("settings.network.checking");
  try {
    const results = await checkMirrors();
    box.innerHTML = results
      .map((r) => {
        const iconClass = r.ok
          ? "fa-circle-check status-success"
          : "fa-circle-xmark status-error";
        const detail = r.ok ? `${r.ms}ms` : r.error || `HTTP ${r.statusCode}`;
        return `<div class="mirror-row">
        <span class="mirror-label"><i class="fas ${iconClass}"></i> ${r.label}</span>
        <span class="status-muted">${detail}</span>
      </div>`;
      })
      .join("");
  } catch (e) {
    box.innerHTML = `<span class="status-error"><i class="fas fa-circle-xmark"></i> ${t("settings.network.checkFailed", { error: e?.message || t("profileModal.unknownReason") })}</span>`;
  }
};

// TÍNH NĂNG MỚI: trang "Mods & Resource Packs" — dùng @xmcl/mod-parser +
// @xmcl/resourcepack để đọc metadata trực tiếp từ file .jar/.zip, xem
// src/core/mods.js. Chỉ refresh lại phần #mods-content (không dựng lại cả
// trang) sau khi bật/tắt/xoá, để giữ nguyên lựa chọn dropdown của người dùng.
window.switchModsTab = function (tab) {
  setModsTab(tab);
  document.querySelectorAll("#mods-content .mods-tab").forEach((btn) => {
    const active = btn.dataset.tab === tab;
    btn.classList.toggle("active", active);
    btn.setAttribute("aria-selected", String(active));
  });
  document.querySelectorAll("#mods-content .mods-section").forEach((panel) => {
    panel.hidden = panel.dataset.tab !== tab;
  });
  if (tab === "news") mountNews(findLastProfile() || profilesCache[0]);
};

window.filterModList = function (input) {
  const query = input.value.trim().toLowerCase();
  input
    .closest(".mods-section")
    ?.querySelectorAll("[data-search]")
    .forEach((row) => {
      row.hidden = !row.dataset.search.includes(query);
    });
};

function renderModsLoading() {
  return `<p class="mods-empty-text"><i class="fas fa-spinner fa-spin"></i> ${escapeHtml(t("profileModal.loading"))}</p>`;
}

// Chỉ kết quả của lần nạp mới nhất được vẽ (tránh đổi cấu hình nhanh thì danh
// sách cũ về sau ghi đè danh sách mới).
let modsLoadSeq = 0;

async function reloadModsBody(profileId) {
  const box = document.getElementById("mods-content");
  if (!box) return;
  const seq = ++modsLoadSeq;
  let mods = [];
  let packs = [];
  let error = "";
  // Tab bản cập nhật chỉ có ở trang chủ, cho đúng cấu hình đang chọn.
  const news = currentPageName === "home";
  try {
    [mods, packs] = await Promise.all([
      listMods(profileId),
      listResourcePacks(profileId),
    ]);
  } catch (e) {
    console.error("[reloadModsBody]", e);
    error = String(e?.message || t("common.unknownError"));
  }
  if (seq !== modsLoadSeq || !box.isConnected) return;
  // Giữ nguyên từ khoá tìm kiếm và vị trí cuộn của từng danh sách.
  const state = [...box.querySelectorAll(".mods-section")].map((el) => ({
    query: el.querySelector(".mods-search")?.value || "",
    scrollTop: el.scrollTop,
  }));
  box.innerHTML = renderModsBody(profileId, mods, packs, { news, error });
  if (news) mountNews(profilesCache.find((p) => p.id === profileId));
  box.querySelectorAll(".mods-section").forEach((el, i) => {
    const input = el.querySelector(".mods-search");
    if (input && state[i]?.query) {
      input.value = state[i].query;
      window.filterModList(input);
    }
    el.scrollTop = state[i]?.scrollTop || 0;
  });
}

window.onModsProfileChange = async function (profileId) {
  const openFolderBtn = document
    .querySelector("#mods-content")
    ?.parentElement?.querySelector(
      'button[onclick^="window.openModsFolderUI"]',
    );
  if (openFolderBtn)
    openFolderBtn.setAttribute(
      "onclick",
      `window.openModsFolderUI('${profileId}')`,
    );

  // Đồng bộ thư mục đích tải mod nếu popup Modrinth đang mở sẵn
  try {
    await modrinth.setActiveProfile({ profileId });
  } catch (e) {
    console.error("[onModsProfileChange] setActiveProfile", e);
  }

  await reloadModsBody(profileId);
};

window.toggleModUI = async function (profileId, file, enabled) {
  const row = [...document.querySelectorAll("#mods-content .mod-row")].find(
    (el) => el.dataset.file === file,
  );
  const input = row?.querySelector("input[type=checkbox]");
  if (input) input.disabled = true; // chặn bấm dồn khi đang đổi tên file
  try {
    const result = await setModEnabled(profileId, file, enabled);
    if (!row) return await reloadModsBody(profileId);
    row.dataset.file = result.file;
    row.classList.toggle("disabled", !enabled);
    const label = row.querySelector(".mod-toggle");
    if (label) label.title = enabled ? t("mods.toggleOff") : t("mods.toggleOn");
    const fileEl = row.querySelector(".mod-file");
    if (fileEl)
      fileEl.textContent = fileEl.textContent.replace(file, result.file);
    if (input) input.disabled = false;
  } catch (e) {
    window.appDialog({ type: "error", message: e });
    await reloadModsBody(profileId);
  }
};

window.deleteModUI = async function (profileId, file) {
  if (!(await confirmDelete(t("dialog.deleteMod", { name: file })))) return;
  try {
    await deleteMod(profileId, file);
  } catch (e) {
    window.appDialog({ type: "error", message: e });
  } finally {
    await reloadModsBody(profileId);
  }
};

window.openModsFolderUI = async function (profileId) {
  await openModsFolder(profileId);
};

window.openResourcePacksFolderUI = async function (profileId) {
  await openResourcePacksFolder(profileId);
};

window.chooseGameFolder = async function () {
  const dir = await selectFolder();
  if (!dir) return;
  const input = document.getElementById("root-path");
  if (input) input.value = dir;
  await window.saveSettings();
};

function showMsaModal() {
  currentMsaDeviceCode = null;
  msaLoginAbandoned = false;
  const codeEl = document.getElementById("msa-device-code");
  if (codeEl) codeEl.textContent = "------";
  document.getElementById("msa-device-modal")?.classList.add("show");
}

function hideMsaModal() {
  document.getElementById("msa-device-modal")?.classList.remove("show");
}

// Đăng nhập tài khoản Microsoft - bằng popup form login
// phương pháp trực tiếp từ launcher
window.doMicrosoftLoginAccount = async function () {
  dismissLoginError();

  try {
    const account = await loginWithMicrosoftAccount();
    upsertAccountAndActivate(account);
    await saveConfig(config);
    showPage("home");
  } catch (error) {
    console.error(error);
    showDialog(error);
  }
};

// Đăng nhập bằng tài khoản Microsoft — luồng "device code": không có cửa sổ
// popup nhúng nào yêu cầu nhập mật khẩu ở đây. Launcher chỉ hiện 1 mã ngắn
// (nhận qua onMicrosoftDeviceCode ở trên) và chờ người dùng tự xác thực trên
// trình duyệt hệ thống của họ ở microsoft.com/link.
window.doMicrosoftLoginAuthentication = async function () {
  if (msaLoginInProgress) return;

  dismissLoginError();
  msaLoginInProgress = true;
  showMsaModal();

  try {
    const account = await loginWithMicrosoftAuthentication();
    if (msaLoginAbandoned) return; // người dùng đã bấm Huỷ, bỏ qua kết quả trễ

    upsertAccountAndActivate(account);
    await saveConfig(config);
    hideMsaModal();
    showPage("home");
  } catch (error) {
    console.error(error);
    hideMsaModal();
    if (!msaLoginAbandoned) showDialog(error);
  } finally {
    msaLoginInProgress = false;
  }
};

// Không có API huỷ giữa chừng luồng device code (giới hạn của prismarine-auth)
// — bấm Huỷ chỉ đóng modal và bỏ qua kết quả trả về trễ, còn yêu cầu xác
// thực bên phía Microsoft sẽ tự hết hạn sau khoảng 15 phút.
window.cancelMsaLogin = function () {
  msaLoginAbandoned = true;
  hideMsaModal();
};

window.copyMsaCode = async function () {
  if (!currentMsaDeviceCode?.userCode) return;
  try {
    await navigator.clipboard.writeText(currentMsaDeviceCode.userCode);
    const btn = document.querySelector(".btn-msa-copy");
    if (btn) {
      btn.classList.add("copied");
      setTimeout(() => btn.classList.remove("copied"), 1500);
    }
  } catch (e) {
    console.error("[copyMsaCode]", e);
  }
};

window.openMsaLoginPage = async function () {
  const url =
    currentMsaDeviceCode?.verificationUri || "https://www.microsoft.com/link";
  try {
    await openMicrosoftLoginPage(url);
  } catch (e) {
    console.error("[openMsaLoginPage]", e);
  }
};

// Đăng nhập Offline bằng tên
window.doOfflineLogin = async function () {
  dismissLoginError();

  const input = document.getElementById("offline-username");
  const username = input ? input.value.trim() : "";

  if (!username) {
    showDialog(t("login.offline.enterUsername"));
    return;
  }
  if (!/^[A-Za-z0-9_]{3,16}$/.test(username)) {
    showDialog(t("login.offline.invalidUsername"));
    return;
  }

  const account = await loginOffline(username);
  upsertAccountAndActivate(account);
  await saveConfig(config);
  showPage("home");
};

// Đăng nhập bằng tài khoản ely.by
window.doElyByLogin = async function () {
  dismissLoginError();

  const usernameInput = document.getElementById("elyby-username");
  const passwordInput = document.getElementById("elyby-password");
  const username = usernameInput ? usernameInput.value.trim() : "";
  const password = passwordInput ? passwordInput.value : "";

  if (!username || !password) {
    showDialog(t("login.elyby.missingCredentials"));
    return;
  }

  try {
    const account = await loginWithElyBy(username, password);
    upsertAccountAndActivate(account);
    await saveConfig(config);
    showPage("home");
  } catch (error) {
    console.error(error);
    showDialog(error);
  }
};

// Đăng xuất — xoá hẳn tài khoản hiện tại khỏi danh sách chuyển nhanh (khác
// với "chuyển tài khoản" trong dropdown, chỉ đổi active mà vẫn giữ trong
// danh sách). Nếu còn tài khoản khác đã lưu, launcher không bắt đăng nhập
// lại từ đầu mà quay về trang chủ với danh sách để người dùng tự chọn qua
// dropdown; nếu hết tài khoản thì mới về trang đăng nhập.
window.logout = async function () {
  // Đăng xuất thật sự cho tài khoản Microsoft: xoá cache refresh token, nếu
  // không lần đăng nhập kế tiếp sẽ tự động dùng lại phiên cũ mà không hiện
  // mã mới.
  if (currentAccount?.meta?.type === "msa") {
    try {
      await logoutMicrosoft(currentAccount.uuid, currentAccount.meta?.provider);
    } catch (e) {
      console.error("[logout]", e);
    }
  }

  if (currentAccount?.meta?.type === "elyby") {
    try {
      await logoutElyby(currentAccount.uuid);
    } catch (e) {
      console.error("[logout]", e);
    }
  }

  if (currentAccount) {
    config.accounts = (config.accounts || []).filter(
      (a) => a.uuid !== currentAccount.uuid,
    );
    accounts = config.accounts;
  }

  const next = config.accounts?.[0] || null;
  currentAccount = next;
  config.activeAccountId = next?.uuid || null;
  config.lastAccount = next;
  await saveConfig(config);
  refreshAuthHeader();
  showPage(currentAccount ? "home" : "login");
};

// Áp dụng bản dịch cho các phần tĩnh nằm ngoài router (sidebar/nav) — các
// trang trong #content tự dịch lại mỗi lần render() nên không cần xử lý ở đây.
function applyStaticTranslations() {
  const map = {
    "nav-label-home": "nav.home",
    "nav-label-versions": "nav.versions",
    "nav-label-mods": "nav.mods",
    "nav-label-settings": "nav.settings",
    "nav-label-downloads": "nav.downloads",
    "nav-label-console": "nav.console",
    "nav-group-explore": "nav.explore",
    "nav-group-system": "nav.system",
  };
  for (const [id, key] of Object.entries(map)) {
    const el = document.getElementById(id);
    if (el) el.textContent = t(key);
  }
  const authText = document.querySelector("#auth-btn div");
  if (authText && !currentAccount) authText.innerHTML = t("common.login");
  setLauncherStatus(launcherState);
  updateTopbarAccount();
  updateBreadcrumb();
}

// Đổi ngôn ngữ ngay lập tức: lưu vào config, render lại toàn bộ phần tĩnh +
// trang đang mở, không cần khởi động lại launcher.
window.changeLocaleUI = async function (locale) {
  setLocale(locale);
  applyStaticTranslations();
  config = await loadConfig();
  config.locale = locale;
  await saveConfig(config);
  await showPage(currentPageName);
};

//
window.changeLauncherOption = async function (launch) {
  setLauncher(launch);
  config = await loadConfig();
  config.launch = launch;
  await saveConfig(config);
  await showPage(currentPageName);
};

// ===================== Trang Tài khoản: xem / đổi skin =====================
// Gọi lại sau mỗi lần đổ HTML có chứa canvas.skin-preview-canvas (render lần
// đầu trang Account, hoặc sau khi refresh #skin-card-body ở dưới).
// Lưu các viewer theo từng container để có thể dispose sau này
//
// Gọi lại sau mỗi lần đổ HTML có chứa .skin-preview-3d
// (render lần đầu trang Account, hoặc sau khi refresh #skin-card-body)
//
function isWebGLAvailable() {
  try {
    const canvas = document.createElement("canvas");
    return !!(
      window.WebGLRenderingContext &&
      (canvas.getContext("webgl") || canvas.getContext("experimental-webgl"))
    );
  } catch {
    return false;
  }
}

const viewers = new Map();
window.initSkinPreview = async function () {
  if (!document.querySelector(".skin-preview-3d[data-skin-url]")) return;
  // Chỉ nạp three.js khi thật sự cần xem skin 3D, để launcher mở nhanh hơn.
  const { SkinViewer, WalkingAnimation } = await import("skinview3d");
  document
    .querySelectorAll(".skin-preview-3d[data-skin-url]")
    .forEach((container) => {
      const url = container.dataset.skinUrl;
      const model = container.dataset.model || "default";
      if (!url) return;

      // Hủy viewer cũ nếu có
      if (viewers.has(container)) {
        try {
          const old = viewers.get(container);
          old.viewer?.dispose?.();
          old.observer?.disconnect?.();
        } catch (e) {}
        viewers.delete(container);
      }

      container.innerHTML = "";

      const createViewer = () => {
        const width = container.clientWidth;
        const height = container.clientHeight;

        // Chưa có kích thước → đợi layout
        if (width === 0 || height === 0) {
          requestAnimationFrame(createViewer);
          return;
        }

        // Kiểm tra WebGL trước
        if (!isWebGLAvailable()) {
          container.innerHTML = `
          <div class="skin-preview-fallback">
            <img src="${url}" alt="Skin" style="image-rendering: pixelated; max-width: 120px;" />
            <p>Xem trước 3D không khả dụng</p>
          </div>
        `;
          return;
        }

        try {
          const viewer = new SkinViewer({
            width,
            height,
            skin: url,
            model: model === "slim" ? "slim" : "default",
          });

          container.appendChild(viewer.canvas);

          // Animation
          viewer.animation = new WalkingAnimation();
          viewer.animation.speed = 0.6;

          // Controls
          viewer.controls.enableRotate = true;
          viewer.controls.enableZoom = true;
          viewer.controls.enablePan = false;

          // Resize an toàn
          const observer = new ResizeObserver(() => {
            if (
              viewer &&
              container.clientWidth > 0 &&
              container.clientHeight > 0
            ) {
              viewer.width = container.clientWidth;
              viewer.height = container.clientHeight;
            }
          });
          observer.observe(container);

          // Lưu lại để dispose sau
          viewers.set(container, { viewer, observer });
        } catch (err) {
          console.warn(
            "[SkinViewer] WebGL không khả dụng, dùng fallback 2D:",
            err.message,
          );

          // Fallback khi WebGL bị lỗi (Linux VMware, máy yếu...)
          container.innerHTML = `
            <div class="skin-preview-fallback">
              <img 
                src="${url}" 
                alt="Skin Preview" 
                style="image-rendering: pixelated; max-width: 140px; max-height: 280px;"
              />
              <p>Xem trước 3D không khả dụng</p>
            </div>
          `;
        }
      };

      // Đợi 1 frame để layout ổn định
      requestAnimationFrame(createViewer);
    });
};

// Nâng cấp avatar tóm tắt (#account-avatar-img) từ ảnh mineskin.eu (đặt sẵn
// đồng bộ lúc render) sang avatar vẽ từ chính texture skin thật, một khi
// ảnh skin tải xong — vì getSkinAvatarDataUrl() là async nên không thể gán
// thẳng vào src lúc render chuỗi HTML đồng bộ. Nếu không có data-skin-url
// (tài khoản Offline/Ely.by chưa có skin thật) thì giữ nguyên avatar
// mineskin.eu mặc định, không làm gì thêm.
window.initAccountAvatar = function () {
  const img = document.getElementById("account-avatar-img");
  if (!img) return;
  const skinUrl = img.dataset.skinUrl;
  if (!skinUrl) return;
  getSkinAvatarDataUrl(skinUrl, 144)
    .then((dataUrl) => {
      img.src = dataUrl;
    })
    .catch((e) => console.error("[initAccountAvatar]", e));
};

// Mở dialog chọn ảnh PNG (xử lý ở main process, xem src/core/skin.js) rồi
// upload làm skin mới cho tài khoản Microsoft đang đăng nhập.
window.uploadSkinUI = async function (variant) {
  if (!currentAccount) return;
  const statusEl = document.getElementById("skin-upload-status");
  const btns = document.querySelectorAll(".skin-upload-btn");
  btns.forEach((b) => (b.disabled = true));
  if (statusEl) {
    statusEl.innerHTML = `<span class="status-info"><i class="fas fa-spinner fa-spin"></i> Đang tải skin lên...</span>`;
  }

  try {
    const result = await selectAndUploadSkin(currentAccount, variant);
    if (result === null) {
      // Người dùng bấm Huỷ ở dialog chọn file — không phải lỗi.
      if (statusEl) statusEl.innerHTML = "";
      return;
    }
    if (statusEl) {
      statusEl.innerHTML = `<span class="status-success"><i class="fas fa-circle-check"></i> Đã cập nhật skin!</span>`;
      setTimeout(() => {
        if (statusEl) statusEl.innerHTML = "";
      }, 2500);
    }
    await window.reloadAccountSkin();
  } catch (e) {
    console.error("[uploadSkinUI]", e);
    if (statusEl) {
      statusEl.innerHTML = `<span class="status-error"><i class="fas fa-circle-xmark"></i> ${escapeHtml(e?.message || t("common.unknownError"))}</span>`;
    }
  } finally {
    btns.forEach((b) => (b.disabled = false));
  }
};

// Chỉ refresh phần #skin-card-body (không dựng lại cả trang Account), giống
// pattern reloadModsBody() ở trên.
window.reloadAccountSkin = async function () {
  const box = document.getElementById("skin-card-body");
  if (!box || !currentAccount) return;
  const account = currentAccount;
  let skinData = null;
  try {
    skinData = await getSkinInfo(account);
  } catch (e) {
    console.error("[reloadAccountSkin]", e);
  }
  if (currentAccount?.uuid !== account.uuid) return;
  box.innerHTML = renderSkinCardBody(account, skinData);
  window.initSkinPreview?.();
  cacheCurrentAccountSkinData(account, skinData);

  // Avatar tóm tắt ở đầu trang nằm NGOÀI #skin-card-body nên không tự refresh
  // theo — cập nhật data-skin-url sang skin mới rồi nâng cấp lại avatar.
  const avatarImg = document.getElementById("account-avatar-img");
  if (avatarImg) {
    avatarImg.dataset.skinUrl = skinData?.skinUrl || "";
    window.initAccountAvatar?.();
  }

  // Đồng bộ avatar mới (vd sau khi upload skin) sang nút Auth/dropdown
  // chuyển tài khoản.
  refreshAuthHeader();
};

// ============== Modrinth ====================
// Thanh tiến trình RIÊNG cho tải mod/resourcepack/modpack từ popup Modrinth
// — tách khỏi #progress-container (dùng cho launch game) để tránh xung đột
// nếu người dùng vừa tải mod vừa bấm Chơi cùng lúc.
function showModDownloadProgress(data) {
  let bar = document.getElementById("mod-download-toast");
  if (!bar) {
    bar = document.createElement("div");
    bar.id = "mod-download-toast";
    bar.className = "mod-download-toast";
    document.body.appendChild(bar);
  }
  const pct = data.percent >= 0 ? `${data.percent}%` : "…";
  bar.innerHTML = `
    <div class="mod-download-toast-row">
      <i class="fas fa-download"></i>
      <span class="mod-download-toast-name">${escapeHtml(data.filename)}</span>
      <span class="mod-download-toast-pct">${pct}</span>
    </div>
    <div class="mod-download-toast-track">
      <div class="mod-download-toast-fill" style="width:${data.percent >= 0 ? data.percent : 100}%"></div>
    </div>
  `;
  bar.classList.add("show");
}

function hideModDownloadProgress() {
  document.getElementById("mod-download-toast")?.classList.remove("show");
}

initProgress({
  onCancel: () => window.cancelDownload(),
  onRetry: () => window.startGame(),
  onDismiss: dismissLast,
});

modrinth.onDownloadProgress((data) => {
  showModDownloadProgress(data);
  updateTask(data.filename, data.percent, data.filename);
});

window.openModrinthBrowserUI = async function (slugName, profileId) {
  const profile = profilesCache.find((p) => p.id === profileId);
  if (!profile) return;

  await modrinth.openBrowser({
    slugName: slugName,
    profileId: profile.id,
    mcVersion: profile.gameVersion,
    loader: profile.loader?.toLowerCase(),
  });
};

modrinth.onInstalled(({ filename, type }) => {
  hideModDownloadProgress();
  finishTask("done", filename);
  const label =
    type === "mod"
      ? "mod"
      : type === "resourcepack"
        ? "resource pack"
        : "modpack";
  const toast = document.getElementById("settings-toast");
  if (toast) {
    const textEl = toast.querySelector("span") || toast;
    textEl.textContent = `Đã tải ${label}: ${filename}`;
    toast.classList.add("show");
    setTimeout(() => toast.classList.remove("show"), 2500);
  }
  // Chỉ mod/resourcepack mới cần refresh danh sách đang hiển thị trên trang Mods
  if (type === "mod" || type === "resourcepack") {
    reloadModsBody(config.lastProfileId);
  }
});

modrinth.onInstallFailed(({ filename }) => {
  hideModDownloadProgress(); // ĐỪNG quên dòng này ở nhánh lỗi
  finishTask("error", filename);
  window.appDialog({ type: "error", message: `Tải "${filename}" thất bại` });
});

modrinth.onInstallNote(({ message }) => {
  window.appDialog({ type: "info", title: "Modpack", message });
});

modrinth.onModpackProgress((stage) => {
  updateTask(stage.label, stage.percent, "modpack");
  showModDownloadProgress({
    filename: stage.label,
    percent: stage.percent ?? -1,
  });
});

modrinth.onModpackInstalled(async ({ profileId, profileName, failedFiles }) => {
  hideModDownloadProgress();
  finishTask("done", profileName);
  config = await loadConfig(); // nạp lại config — installMrpack đã thêm profile mới
  profilesCache = await listProfiles();

  const warn = failedFiles
    ? ` (${failedFiles} file tải thất bại, kiểm tra lại sau)`
    : "";
  const proceed = await window.appDialog({
    type: "success",
    title: "Đã cài modpack",
    message: `Modpack "${profileName}" đã sẵn sàng${warn}. Chuyển sang chơi ngay?`,
    confirmText: "Chơi ngay",
    cancelText: "Để sau",
    type: "confirm",
  });

  if (proceed) {
    hideModDownloadProgress();
    config.lastProfileId = profileId;
    await saveConfig(config);
    showPage("home");
  }
});

modrinth.onModpackFailed(({ message }) => {
  hideModDownloadProgress();
  finishTask("error", message);
  window.appDialog({ type: "error", title: "Cài modpack thất bại", message });
});

// ========================================================================
// =================== Khởi động
(async function init() {
  const versionLauncher = document.querySelector(".version");
  versionLauncher.textContent = `v${version}`;
  document.getElementById("sidebar-credit").textContent = description;

  config = await loadConfig();
  setLocale(config.locale || "vi");
  applyStaticTranslations();
  log("INFO", `N0Launcher v${version}`);

  accounts = Array.isArray(config.accounts) ? config.accounts : [];
  currentAccount =
    accounts.find((a) => a.uuid === config.activeAccountId) ||
    config.lastAccount ||
    accounts[0] ||
    null;

  profilesCache = await listProfiles();
  preloadAccountSkinCache(); // chạy nền, không chặn màn hình đầu tiên
  showPage("home");
})();

initWindowControls();
