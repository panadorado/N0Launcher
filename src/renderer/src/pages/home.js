import { escapeHtml } from "../utils/html.js";
import { t } from "../i18n/index.js";
import { renderNewsTabs } from "./mods.js";

// Trang chủ. Chạy trong renderer (browser), không cần Node/IPC.
//
// getVersionList được truyền vào là window.api.getVersionList (một lời gọi
// IPC hợp lệ, trả về Promise<Array>) — vẫn dùng để lấy tin tức/tính năng nổi
// bật theo phiên bản Minecraft (xem src/core/versions.js). Cấu hình đang
// được chơi gần nhất (lastProfile) được truyền vào từ app.js, lấy từ danh
// sách Cấu hình (xem src/core/profiles.js) thay vì config.version đơn lẻ
// như trước — vì giờ có thể có nhiều cấu hình (Vanilla/Forge/NeoForge/Fabric).
export function typeAccount(type) {
  let meta = null;

  switch (type) {
    case "msa": {
      meta = t("account.type.msa");
      break;
    }
    case "elyby": {
      meta = t("account.type.elyby");
      break;
    }
    case "mojang": {
      meta = t("account.type.mojang");
      break;
    }
    default: {
      meta = t("account.type.mojang");
      break;
    }
  }
  return meta;
}

// Bảng màu tĩnh cho badge/icon theo versionInfo.color.
// QUAN TRỌNG: Tailwind quét mã nguồn để tìm CHUỖI CLASS ĐẦY ĐỦ, không chạy
// code — nên không được ghép class kiểu `bg-${color}-500/15` (Tailwind sẽ
// không bao giờ thấy "bg-blue-500/15" là 1 chuỗi trọn vẹn ở đâu cả, dẫn tới
// CSS không được sinh ra và phần tử mất style). Thay vào đó khai báo sẵn
// từng class đầy đủ trong object bên dưới, giống cách LOADER_DISPLAY đang
// làm ở version.js.
const VERSION_BADGE_CLASSES = {
  slate: "version-badge version-badge-slate",
  gray: "version-badge version-badge-gray",
  zinc: "version-badge version-badge-zinc",
  neutral: "version-badge version-badge-neutral",
  stone: "version-badge version-badge-stone",
  red: "version-badge version-badge-red",
  orange: "version-badge version-badge-orange",
  amber: "version-badge version-badge-amber",
  yellow: "version-badge version-badge-yellow",
  lime: "version-badge version-badge-lime",
  green: "version-badge version-badge-green",
  emerald: "version-badge version-badge-emerald",
  teal: "version-badge version-badge-teal",
  cyan: "version-badge version-badge-cyan",
  sky: "version-badge version-badge-sky",
  blue: "version-badge version-badge-blue",
  indigo: "version-badge version-badge-indigo",
  violet: "version-badge version-badge-violet",
  purple: "version-badge version-badge-purple",
  fuchsia: "version-badge version-badge-fuchsia",
  pink: "version-badge version-badge-pink",
  rose: "version-badge version-badge-rose",
};

const MODLOADER_BADGE_CLASS = {
  vanilla: VERSION_BADGE_CLASSES["emerald"],
  forge: VERSION_BADGE_CLASSES["slate"],
  neoforge: VERSION_BADGE_CLASSES["orange"],
  fabric: VERSION_BADGE_CLASSES["cyan"],
};

const MODLOADER_ICON_NAME = {
  vanilla: "fa-brands fa-bitbucket",
  forge: "fas fa-hammer",
  neoforge: "fab fa-gitlab",
  fabric: "fas fa-layer-group",
};

function versionBadgeModLoader(nameloader) {
  return MODLOADER_BADGE_CLASS[nameloader] || VERSION_BADGE_CLASSES.blue;
}

// Badges tóm tắt cấu hình đang chơi (phiên bản Minecraft / phiên bản
// loader / tên cấu hình) — hiển thị trên trang Home, ngay trong toolbar
// của khối Mods nhúng (xem renderModsToolbarLocked trong mods.js).
// Trước đây icon của badge thứ 3 được suy ra bằng cách tách từ đầu tiên
// trong profile.name (vd "NeoForge 1.21.1" -> "NeoForge") rồi tra vào bảng
// icon — cách này VỠ ngay khi người dùng đặt tên tuỳ ý (vd "SMP-Fantacy"),
// vì tên đó không khớp bất kỳ key nào trong bảng. Giờ tra thẳng theo
// profile.loader ('vanilla'|'forge'|'neoforge'|'fabric'), luôn đúng bất kể
// người dùng đặt tên cấu hình là gì.
export function renderProfileBadges(profile) {
  if (!profile) return "";
  const badgeClass = versionBadgeModLoader(profile.loader);
  const iconName = MODLOADER_ICON_NAME[profile.loader] || "fas fa-cube";

  return `
    <span class="version-badge ${badgeClass}">
      <i class="fas fa-cube"></i>
      ${escapeHtml(profile.gameVersion)}
    </span>
    ${
      profile.loaderVersion
        ? `
    <span class="version-badge ${badgeClass}">
      <i class="fa-solid fa-tag"></i>
      ${escapeHtml(profile.loaderVersion)}
    </span>`
        : ""
    }
    <span class="version-badge ${badgeClass}">
      <i class="${iconName}"></i>
      ${escapeHtml(profile.name)}
    </span>
  `;
}

// Khối trang chủ cho cấu hình Vanilla: không có mods/resource pack nên chỉ
// cần badges phiên bản, nút Bắt đầu và nút mở thư mục game.
export function renderVanillaPanel(profile) {
  if (!profile) return "";

  return `
    <div class="mods-container mods-embedded">
      <div class="mods-toolbar">
        <div class="profile-badges-row">${renderProfileBadges(profile)}</div>

        <button onclick="openProfileFolderUI('${profile.id}')" class="btn-open-mods-folder">
          <i class="fas fa-folder-open"></i> ${t("versions.row.openFolder")}
        </button>
      </div>
      <div id="mods-content">${renderNewsTabs()}</div>
    </div>
  `;
}

function metricCard(icon, label, value, note = "") {
  return `
    <div class="metric-card">
      <div class="metric-icon"><i class="${icon}"></i></div>
      <div class="metric-body">
        <p class="metric-label">${escapeHtml(label)}</p>
        <p class="metric-value">${escapeHtml(value)}</p>
        ${note ? `<p class="metric-note">${escapeHtml(note)}</p>` : ""}
      </div>
    </div>`;
}

function renderMetrics(profile, ramMB) {
  if (!profile) return "";
  const loader = profile.loader || "vanilla";
  const loaderName = { vanilla: "Vanilla", forge: "Forge", neoforge: "NeoForge", fabric: "Fabric" }[loader] || loader;
  return `
    <div class="metric-grid">
      ${metricCard("fas fa-cube", t("home.metric.version"), profile.gameVersion, profile.name)}
      ${metricCard("fas fa-layer-group", t("home.metric.loader"), loaderName, profile.loaderVersion || "")}
      ${ramMB ? metricCard("fas fa-memory", t("home.metric.ram"), `${(ramMB / 1024).toFixed(1)} GB`) : ""}
    </div>`;
}

export async function renderHome(currentAccount, modsSectionHtml = "", { profile = null, ramMB = 0 } = {}) {
  const isLoggedIn = !!currentAccount;
  const accountType = typeAccount(currentAccount?.meta?.type);

  return `
    <div class="minecraft-bg">

      <div class="hero-banner">
        <div class="hero-content">
          <span class="hero-badge"><i class="fas fa-cube"></i> Minecraft Java Edition</span>
          <h2 class="hero-title">${escapeHtml(t("home.tagline"))}</h2>
          <p class="hero-subtitle">
            ${
              isLoggedIn
                ? `${t("home.loggedInAs")} <span class="account-name">${escapeHtml(currentAccount.name)}</span> <span>(${escapeHtml(accountType)})</span>`
                : t("home.notLoggedIn")
            }
          </p>
          <div class="hero-actions">
            ${
              profile
                ? `<button id="play-main-btn" onclick="startGame()">
              <i id="play-btn-icon" class="fas fa-play"></i>
              <span id="play-btn-text">${t("common.start")}</span>
            </button>`
                : ""
            }
            <button type="button" class="btn-ghost" onclick="showPage('versions')">
              <i class="fas fa-list"></i> ${escapeHtml(t("home.manageVersions"))}
            </button>
          </div>
        </div>
      </div>

      ${renderMetrics(profile, ramMB)}

      ${
        modsSectionHtml
          ? modsSectionHtml
          : `
      <div class="empty-state home-empty-profile">
        <i class="fas fa-cube"></i>
        <p class="title">${t("home.noProfileTitle")}</p>
        <p class="desc">${t("home.noProfileDesc")}</p>
      </div>
      `
      }

    </div>
  `;
}

export default renderHome;
