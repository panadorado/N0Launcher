// Bảng tin phiên bản trên trang chủ (EmeraldLauncher v1.2). Dữ liệu do main
// process lấy từ nguồn chính thức; mọi nội dung ngoài chỉ được hiển thị dạng chữ.
import { escapeHtml } from "../utils/html.js";
import { t } from "../i18n/index.js";
// Import để Vite đóng gói icon (đường dẫn dạng chuỗi lúc chạy sẽ không được chép).
import vanillaIcon from "../../assets/news/vanilla.svg";
import forgeIcon from "../../assets/news/forge.svg";
import neoforgeIcon from "../../assets/news/neoforge.svg";
import fabricIcon from "../../assets/news/fabric.svg";

const TABS = { vanilla: "Vanilla", forge: "Forge", neoforge: "NeoForge", fabric: "Fabric" };
const ICONS = { vanilla: vanillaIcon, forge: forgeIcon, neoforge: neoforgeIcon, fabric: fabricIcon };

let profile = null;
let tab = "vanilla";
let sequence = 0;
let expandedNote = new Set();

// Nội dung tab "Thông tin cập nhật": chỉ cho loader của cấu hình đang chọn.
export function renderNewsPanel() {
  return `<div class="news-view" id="version-news"><div class="news-body" aria-live="polite"></div></div>`;
}

// Chỉ tải khi tab đang hiện. Không await: lỗi hay mạng chậm ở đây không được
// ảnh hưởng tới phần còn lại của trang.
export function mountNews(current) {
  const root = document.getElementById("version-news");
  if (!root || !current) return;
  profile = current;
  tab = TABS[current.loader] ? current.loader : "vanilla";

  if (!root.dataset.bound) {
    root.dataset.bound = "1";
    root.addEventListener("click", (event) => {
      const button = event.target.closest("button[data-news]");
      if (!button) return;
      const { news, value } = button.dataset;
      if (news === "refresh") load(root, true);
      else if (news === "open") window.api.openNewsLink(value).catch((e) => console.error("[news]", e));
    });
  }
  if (!root.closest("[hidden]") && !root.querySelector(".news-body").hasChildNodes()) load(root);
}

const link = (url, label) =>
  url ? `<button type="button" class="news-link" data-news="open" data-value="${escapeHtml(url)}"><i class="fas fa-arrow-up-right-from-square"></i> ${escapeHtml(label)}</button>` : "";

const refreshButton = () =>
  `<button type="button" class="news-refresh" data-news="refresh"><i class="fas fa-arrows-rotate"></i> ${escapeHtml(t("news.refresh"))}</button>`;

const tagChip = (tag) =>
  ["release", "snapshot", "stable", "beta", "alpha"].includes(tag) ? `<em class="news-tag news-tag-${tag === "release" || tag === "stable" ? "ok" : "warn"}">${escapeHtml(t(`news.tag.${tag}`))}</em>` : "";

const date = (value) => {
  const parsed = new Date(value);
  return value && !Number.isNaN(parsed.getTime()) ? parsed.toLocaleDateString() : value;
};

function note(id, title, text, truncated) {
  return `<details class="news-note" data-note="${id}"${expandedNote.has(id) ? " open" : ""}>
    <summary>${escapeHtml(title)}</summary>
    <pre>${escapeHtml(text)}${truncated ? `\n\n${escapeHtml(t("news.truncated"))}` : ""}</pre>
  </details>`;
}

const errorText = (code) =>
  t(`news.error.${["offline", "rateLimited", "notFound", "invalid"].includes(code) ? code : "http"}`);

function view(result) {
  const { data } = result;
  if (!data) {
    return `<p class="news-alert">${escapeHtml(errorText(result.error))}</p>
      <div class="news-actions">${refreshButton()}${link(result.homeUrl, t("news.official"))}</div>`;
  }
  const tiles = data.rows
    .map(
      (row) => `<div class="news-tile">
        <span>${escapeHtml(t(`news.row.${row.key}`))} ${row.value ? tagChip(row.tag) : ""}</span>
        <strong>${escapeHtml((row.type === "date" ? date(row.value) : row.value) || t("news.none"))}</strong>
      </div>`,
    )
    .join("");
  const api = data.fabricApi;
  return `
    <header class="news-head">
      <div class="news-logo"><img src="${ICONS[data.tab]}" alt="" /></div>
      <div class="news-title">
        <strong>${TABS[data.tab]} · Minecraft ${escapeHtml(data.gameVersion)}</strong>
        <span>${escapeHtml(
          data.tab === "vanilla" ? t("news.current") : t("news.selectedBuild", { build: profile.loaderVersion || t("news.none") }),
        )}</span>
      </div>
      ${refreshButton()}
    </header>
    ${result.stale ? `<p class="news-alert">${escapeHtml(t("news.stale"))} ${escapeHtml(errorText(result.error))}</p>` : ""}
    ${data.notes.map((key) => `<p class="news-hint">${escapeHtml(t(`news.note.${key}`))}</p>`).join("")}
    <div class="news-tiles">${tiles}</div>
    ${
      data.changelog
        ? note(`${data.tab}-main`, `${t("news.changelog")} · ${data.changelog.title || ""}`, data.changelog.text, data.changelog.truncated)
        : `<p class="news-empty">${escapeHtml(data.changelogError ? errorText(data.changelogError) : t("news.noChangelog"))}</p>`
    }
    ${
      api
        ? `<section class="news-api">
            <div class="news-api-head">
              <span>Fabric API</span><strong>${escapeHtml(api.version || t("news.none"))}</strong> ${tagChip(api.tag)}
              ${link(api.url, "Modrinth")}
            </div>
            ${api.text ? note(`${data.tab}-api`, `${t("news.changelog")} · Fabric API`, api.text, api.truncated) : ""}
          </section>`
        : ""
    }
    <footer class="news-foot">
      <span>${escapeHtml(t("news.synced", { time: new Date(result.time).toLocaleString() }))}</span>
      <div class="news-actions">
        ${link(data.changelogUrl, t("news.changelogSource"))}
        ${link(data.sourceUrl, t("news.source"))}
        ${link(data.homeUrl, t("news.official"))}
      </div>
    </footer>`;
}

async function load(root, force = false) {
  const token = ++sequence;
  const body = root.querySelector(".news-body");
  body.innerHTML = `<p class="news-loading"><i class="fas fa-spinner fa-spin"></i> ${escapeHtml(t("news.loading"))}</p>`;
  let result;
  try {
    result = await window.api.getVersionNews(profile.id, tab, force);
  } catch (e) {
    console.error("[news]", e);
    result = { data: null, error: "invalid" };
  }
  // Người dùng đã đổi tab/trang trong lúc chờ.
  if (token !== sequence || !root.isConnected) return;
  body.innerHTML = view(result);
  body.querySelectorAll(".news-note").forEach((el) =>
    el.addEventListener("toggle", () => expandedNote[el.open ? "add" : "delete"](el.dataset.note)),
  );
}
