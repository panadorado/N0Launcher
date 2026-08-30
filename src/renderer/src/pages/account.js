import { escapeHtml } from "../utils/html.js";
import { t } from "../i18n/index.js";
import { typeAccount } from "./home.js";
import { getAccountAvatarFallbackUrl } from "../utils/avatar.js";

// Render phần thân của card "Skin nhân vật" — tách riêng khỏi renderAccount()
// để có thể refresh lại MỘT MÌNH phần này (đổ vào #skin-card-body) ngay sau
// khi upload skin thành công, giống cách trang Mods chỉ refresh #mods-content
// thay vì dựng lại cả trang.
export function renderSkinCardBody(account, skinData) {
  if (!account) {
    return `<p class="settings-hint">${escapeHtml(t("account.notLoggedIn"))}</p>`;
  }

  const variant = skinData?.variant === "slim" ? "slim" : "classic";
  const skinUrl = skinData?.skinUrl || null;
  const editable = !!skinData?.editable;

  // Preview vẽ bằng <canvas> ở phía renderer (xem window.initSkinPreview
  // trong app.js) — cắt-dán các vùng UV mặt trước từ texture skin gốc, để
  // xem trước skin mà không cần thư viện render 3D nào.
  // cavas cũ: `<canvas class="skin-preview-canvas" data-skin-url="${escapeHtml(skinUrl)}" data-variant="${variant}"></canvas>`
  const previewHtml = skinUrl
    ? `<div class="skin-preview-3d" data-skin-url="${escapeHtml(skinUrl)}" data-model="${variant}"></div>`
    : `<div class="skin-preview-fallback">
         <i class="fas fa-user-astronaut"></i>
         <p>${
           skinData?.provider === "offline"
             ? escapeHtml(t("account.skin.offlineNoPreview"))
             : escapeHtml(t("account.skin.noData"))
         }</p>
       </div>`;

  let actionsHtml;
  if (editable) {
    actionsHtml = `
      <div class="skin-upload-actions">
        <button class="btn-check skin-upload-btn" onclick="window.uploadSkinUI('classic')">
          <i class="fas fa-upload"></i> ${escapeHtml(t("account.skin.uploadClassic"))}
        </button>
        <button class="btn-check cyan skin-upload-btn" onclick="window.uploadSkinUI('slim')">
          <i class="fas fa-upload"></i> ${escapeHtml(t("account.skin.uploadSlim"))}
        </button>
      </div>
      <p class="settings-hint">${escapeHtml(t("account.skin.uploadHint"))}</p>
    `;
  } else if (skinData?.provider === "elyby") {
    actionsHtml = `<p class="settings-hint">${t("account.skin.elybyHint")}</p>`;
  } else if (skinData?.provider === "offline") {
    actionsHtml = `<p class="settings-hint">${escapeHtml(t("account.skin.offlineHint"))}</p>`;
  } else {
    actionsHtml = "";
  }

  return `
    <div class="skin-layout">
      <div class="skin-preview-box">${previewHtml}</div>
      <div class="skin-info-box">
        <div class="skin-variant-badge">
          <i class="fas fa-shirt"></i> ${escapeHtml(t("account.skin.currentVariant"))} <strong>${variant === "slim" ? escapeHtml(t("account.skin.variantSlim")) : escapeHtml(t("account.skin.variantClassic"))}</strong>
        </div>
        ${actionsHtml}
        <div id="skin-upload-status"></div>
      </div>
    </div>
  `;
}

// `skinData` được app.js lấy sẵn qua IPC (skin:get) trước khi gọi renderAccount(),
// theo đúng pattern render-thuần-đồng-bộ đang dùng cho các trang khác (xem
// renderModsBody nhận sẵn `mods`/`packs` thay vì tự gọi IPC bên trong).
export function renderAccount(account, skinData) {
  if (!account) {
    return `
      <div class="settings-page account-page">
        <div class="setting-container">
          <div class="settings-header">
            <h2 class="settings-title"><i class="fas fa-user"></i> ${escapeHtml(t("account.title"))}</h2>
            <div class="settings-underline"></div>
          </div>
          <p class="settings-hint">${escapeHtml(t("account.noAccountLoggedIn"))}</p>
          <button class="btn-browse" onclick="window.showPage('login')">
            <i class="fas fa-right-to-bracket"></i> ${escapeHtml(t("account.loginNow"))}
          </button>
        </div>
      </div>
    `;
  }

  const skinUrl = skinData?.skinUrl || null;

  // Avatar: hiện NGAY avatar mineskin.eu (đồng bộ, giống mọi nơi khác trong
  // app) làm ảnh mặc định/fallback. `getSkinAvatarDataUrl()` (canvas, đọc từ
  // chính texture skin) là hàm ASYNC nên không thể chèn thẳng vào chuỗi
  // render đồng bộ này — thay vào đó gắn data-skin-url, để
  // window.initAccountAvatar() (app.js) tự nâng cấp src sau khi DOM đã có
  // trong trang, y hệt pattern window.initSkinPreview() đang dùng cho canvas
  // xem trước toàn thân.
  return `
    <div class="settings-page account-page">
      <div class="setting-container">
        <div class="settings-header">
          <h2 class="settings-title"><i class="fas fa-user"></i> ${escapeHtml(t("account.yourAccount"))}</h2>
          <div class="settings-underline"></div>
          <p class="settings-subtitle">${escapeHtml(t("account.subtitle"))}</p>
        </div>

        <div class="settings-cards">
          <div class="settings-card account-summary-card">
            <img
              id="account-avatar-img"
              class="account-avatar-lg"
              src="${getAccountAvatarFallbackUrl(account, skinData, 72)}"
              data-skin-url="${skinUrl ? escapeHtml(skinUrl) : ""}"
              alt="${escapeHtml(account.name)}"
            />
            <div>
              <div class="account-summary-name">${escapeHtml(account.name)}</div>
              <div class="account-summary-type">${escapeHtml(typeAccount(account.meta?.type))}</div>
            </div>
          </div>

          <div class="settings-card">
            <div class="settings-card-header">
              <i class="fas fa-shirt settings-card-icon-green"></i>
              <label class="settings-card-title">${escapeHtml(t("account.skin.cardTitle"))}</label>
            </div>
            <div id="skin-card-body">
              ${renderSkinCardBody(account, skinData)}
            </div>
          </div>
        </div>

        <button class="btn-browse" style="margin-top:1.25rem" onclick="window.showPage('home')">
          <i class="fas fa-arrow-left"></i> ${escapeHtml(t("common.back"))}
        </button>
      </div>
    </div>
  `;
}

export default renderAccount;
