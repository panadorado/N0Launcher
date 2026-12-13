import { escapeHtml } from "../utils/html.js";
import { t } from "../i18n/index.js";
import { renderNewsPanel } from "./newsPanel.js";

function formatSize(bytes) {
  if (!bytes) return "";
  const mb = bytes / (1024 * 1024);
  return mb >= 1
    ? `${mb.toFixed(1)} MB`
    : `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

// Tên/mô tả mod & resource pack đọc trực tiếp từ file người dùng tự thả vào
// thư mục mods/ — KHÔNG đáng tin, phải escape trước khi chèn vào innerHTML.
// Tên file (mod.file) còn được dùng làm tham số cho toggleModUI/deleteModUI;
// để tránh phải escape 2 lớp (HTML attribute + JS string literal) dễ sai,
// ta lưu nó vào data-file và đọc lại bằng dataset thay vì nhúng thẳng vào
// chuỗi onclick.
// Chỉ hiện ô tìm kiếm khi danh sách đủ dài.
const SEARCH_THRESHOLD = 8;

function renderSearch(count) {
  if (count <= SEARCH_THRESHOLD) return "";
  return `<input type="search" class="mods-search" placeholder="${escapeHtml(t("mods.search"))}" aria-label="${escapeHtml(t("mods.search"))}" oninput="window.filterModList(this)" />`;
}

function renderModRow(profileId, mod) {
  const safeName = escapeHtml(mod.name);
  const safeFile = escapeHtml(mod.file);
  const safeVersion = escapeHtml(mod.version);
  return `
    <div class="mod-row ${mod.enabled ? "" : "disabled"}" data-file="${safeFile}" data-search="${escapeHtml(`${mod.name} ${mod.file}`.toLowerCase())}">
      <div class="mod-info">
        <p class="mod-name">
          ${safeName}
          ${mod.version ? `<span class="mod-version">${safeVersion}</span>` : ""}
          ${mod.unrecognized ? `<i class="fas fa-triangle-exclamation mod-warning" title="${escapeHtml(t("mods.unrecognizedMetadata"))}"></i>` : ""}
        </p>
        <p class="mod-file">${safeFile}${mod.size ? ` · ${formatSize(mod.size)}` : ""}</p>
      </div>
      <div class="mod-actions">
        <label class="mod-toggle" title="${mod.enabled ? t("mods.toggleOff") : t("mods.toggleOn")}">
          <input type="checkbox" ${mod.enabled ? "checked" : ""} onchange="window.toggleModUI('${profileId}', this.closest('.mod-row').dataset.file, this.checked)" />
          <div class="mod-toggle-track"></div>
          <div class="mod-toggle-thumb"></div>
        </label>
        <button onclick="window.deleteModUI('${profileId}', this.closest('.mod-row').dataset.file)" title="${t("mods.delete")}" class="btn-delete-mod">
          <i class="fas fa-trash"></i>
        </button>
      </div>
    </div>
  `;
}

function renderPackCard(pack) {
  const icon = pack.icon
    ? `<img src="${pack.icon}" class="pack-icon" loading="lazy" decoding="async" />`
    : `<div class="pack-icon-placeholder"><i class="fas fa-image"></i></div>`;
  return `
    <div class="pack-row" data-search="${escapeHtml(`${pack.file} ${pack.description || ""}`.toLowerCase())}">
      ${icon}
      <div class="pack-info">
        <p class="pack-name">${escapeHtml(pack.file)}</p>
        <p class="pack-desc">${pack.description ? escapeHtml(pack.description) : pack.unrecognized ? escapeHtml(t("mods.unrecognizedPackMeta")) : ""}</p>
      </div>
    </div>
  `;
}

// Tab đang mở, giữ nguyên khi danh sách được nạp lại hoặc chuyển trang.
let activeModsTab = "mods";

export function setModsTab(tab) {
  activeModsTab = tab === "packs" || tab === "news" ? tab : "mods";
}

function renderTabButton(id, icon, label, count, current) {
  const active = id === current;
  return `
    <button type="button" role="tab" id="mods-tab-${id}" class="mods-tab ${active ? "active" : ""}" data-tab="${id}" aria-selected="${active}" aria-controls="mods-panel-${id}" onclick="window.switchModsTab('${id}')">
      <i class="fas ${icon}"></i> ${label}
      ${count === null ? "" : `<span class="mods-tab-count">${count}</span>`}
    </button>`;
}

function renderPanel(id, count, listHtml, current) {
  const search = renderSearch(count);
  return `
    <div class="mods-section" role="tabpanel" id="mods-panel-${id}" data-tab="${id}" aria-labelledby="mods-tab-${id}" ${id === current ? "" : "hidden"}>
      ${search ? `<div class="mods-section-header">${search}</div>` : ""}
      ${listHtml}
    </div>`;
}

const newsTab = (current) =>
  renderTabButton("news", "fa-circle-info icon-news", escapeHtml(t("news.tab")), null, current);

// Vanilla không có mods/resource pack nên chỉ còn tab bản cập nhật.
export function renderNewsTabs() {
  return `
    <div class="mods-sections">
      <div class="mods-tabs" role="tablist">${newsTab("news")}</div>
      ${renderPanel("news", 0, renderNewsPanel(), "news")}
    </div>`;
}

// news: thêm tab bản cập nhật (chỉ trang chủ). error: danh sách không đọc được
// nhưng các tab vẫn phải dùng được.
export function renderModsBody(profileId, mods, packs, { news = false, error = "" } = {}) {
  const current = activeModsTab === "news" && !news ? "mods" : activeModsTab;
  const failed = error ? `<p class="mods-empty-text">${escapeHtml(error)}</p>` : "";

  const modsList = mods.length
    ? mods.map((m) => renderModRow(profileId, m)).join("")
    : failed || `<p class="mods-empty-text">${t("mods.emptyMods")} <code>mods/</code>.</p>`;

  const packsList = packs.length
    ? packs.map(renderPackCard).join("")
    : failed || `<p class="mods-empty-text">${t("mods.emptyPacks")} <code>resourcepacks/</code>.</p>`;

  return `
    <div class="mods-sections">
      <div class="mods-tabs" role="tablist">
        ${renderTabButton("mods", "fa-cubes icon-mods", t("mods.sectionMods"), mods.length, current)}
        ${renderTabButton("packs", "fa-palette icon-packs", t("mods.sectionPacks"), packs.length, current)}
        ${news ? newsTab(current) : ""}
      </div>
      ${renderPanel("mods", mods.length, modsList, current)}
      ${renderPanel("packs", packs.length, packsList, current)}
      ${news ? renderPanel("news", 0, renderNewsPanel(), current) : ""}
    </div>
  `;
}

export function renderMods(profiles, selectedProfileId, bodyHtml) {
  const modded = (profiles || []).filter((p) => p.loader !== "vanilla");

  if (!modded.length) {
    return `
      <div class="mods-empty">
        <i class="fas fa-puzzle-piece icon-xl"></i>
        <p class="title">${t("mods.emptyPageTitle")}</p>
        <p class="desc">${t("mods.emptyPageDesc")}</p>
      </div>
    `;
  }

  const activeId = modded.some((p) => p.id === selectedProfileId)
    ? selectedProfileId
    : modded[0].id;
  const options = modded
    .map((p) => {
      return `<option value="${p.id}" ${p.id === activeId ? "selected" : ""}>${escapeHtml(p.name)} (${p.loader})</option>`;
    })
    .join("");

  return `
    <div class="mods-page">
      <div class="mods-container">
        <!-- Header -->
        <div class="mods-header">
          <p class="eyebrow">${t("eyebrow.mods")}</p>
          <h2 class="mods-title">
            <i class="fa-solid fa-puzzle-piece"></i>
            ${t("mods.title")}
          </h2>
          <div class="mods-underline"></div>
          <p class="mods-subtitle">${t("mods.subtitle")}</p>
        </div>
        <!-- ------ -->

        <div class="mods-toolbar">
          <select id="mods-profile-select" onchange="window.onModsProfileChange(this.value)">
            ${options}
          </select>
          <div id="mods-btn-menu">
            <button onclick="window.openModrinthBrowserUI('mods','${activeId}')" class="btn-open-mods-folder btn-left-style">Mods</button>
            <button onclick="window.openModrinthBrowserUI('resourcepacks','${activeId}')" class="btn-open-mods-folder btn-left-style">Resource Packs</button>
            <!-- NoTested
            <button onclick="window.openModrinthBrowserUI('modpacks','${activeId}')" class="btn-open-mods-folder btn-right-style">ModPacks</button>
            -->
          </div>
          <div id="mods-btn-menu">
            <button onclick="window.openModsFolderUI('${activeId}')" class="btn-open-mods-folder btn-left-style">
              <i class="fas fa-folder-open"></i> Mods
            </button>
            <button onclick="window.openResourcePacksFolderUI('${activeId}')" class="btn-open-mods-folder btn-right-style">
              <i class="fas fa-folder-open"></i> Resource Pack
            </button>
          </div>
        </div>
        <div id="mods-content">${bodyHtml}</div>
      </div>
    </div>
  `;
}

// Biến thể toolbar dùng khi nhúng mục Mods vào trang Home — chỉ hiển thị
// ĐÚNG 1 profile (cấu hình đang chơi gần nhất), khoá cứng dropdown chọn
// profile (disabled, chỉ 1 <option>) vì ngữ cảnh này không cho phép đổi
// sang profile khác, và đưa nút "Bắt đầu" vào chung hàng với toolbar.
//
// KHÔNG còn hiển thị tiêu đề "Mods & Resource Packs" (mods-header) vì dư
// thừa khi đã nằm sẵn trên trang Home — thay vào đó hiện badges phiên bản
// (game version / loader version / tên cấu hình) do home.js tính sẵn và
// truyền vào qua `badgesHtml`, đặt cùng hàng với toolbar còn lại.
export function renderModsToolbarLocked(profile, bodyHtml, badgesHtml = "") {
  if (!profile) return "";

  return `
    <div class="mods-container mods-embedded">
      <div class="mods-toolbar">
        ${badgesHtml ? `<div class="profile-badges-row">${badgesHtml}</div>` : ""}

        <select id="mods-profile-select" disabled>
          <option value="${profile.id}" selected>${escapeHtml(profile.name)} (${profile.loader})</option>
        </select>

        <div id="mods-btn-menu">
          <button onclick="window.openModrinthBrowserUI('mods','${profile.id}')" class="btn-open-mods-folder btn-left-style">Mods</button>
          <button onclick="window.openModrinthBrowserUI('resourcepacks','${profile.id}')" class="btn-open-mods-folder btn-left-style">Resource Packs</button>
          
          <!-- NoTested
          <button onclick="window.openModrinthBrowserUI('modpacks','${profile.id}')" class="btn-open-mods-folder btn-right-style">ModPacks</button>
          -->
          </div>
        <div id="mods-btn-menu">
          <button onclick="window.openModsFolderUI('${profile.id}')" class="btn-open-mods-folder btn-left-style">
            <i class="fas fa-folder-open"></i> Mods
          </button>
          <button onclick="window.openResourcePacksFolderUI('${profile.id}')" class="btn-open-mods-folder btn-right-style">
            <i class="fas fa-folder-open"></i> Resource Pack
          </button>
        </div>
      </div>

      <div id="mods-content">${bodyHtml}</div>
    </div>
  `;
}

export default renderMods;
