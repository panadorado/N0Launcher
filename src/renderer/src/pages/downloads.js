import { escapeHtml } from "../utils/html.js";
import { t } from "../i18n/index.js";
import { activity } from "../utils/activity.js";
import { renderProgressPanel } from "../utils/progressPanel.js";

const STATUS_ICON = {
  done: "fa-circle-check",
  error: "fa-circle-xmark",
  cancelled: "fa-stop",
};

export function renderDownloadsBody() {
  const { history } = activity;
  const active =
    renderProgressPanel() ||
    `<div class="panel"><div class="panel-empty"><i class="fas fa-download"></i><p>${escapeHtml(t("downloads.empty"))}</p></div></div>`;

  const done = history.length
    ? `<h3 class="panel-title">${escapeHtml(t("downloads.history"))}</h3>
       <div class="panel">${history
         .map(
           (item) => `<div class="history-row" data-status="${item.status}">
             <i class="fas ${STATUS_ICON[item.status] || "fa-circle-info"}"></i>
             <span>${escapeHtml(item.label)}</span>
             <time>${item.time.toLocaleTimeString()}</time>
           </div>`,
         )
         .join("")}</div>`
    : "";

  return `<h3 class="panel-title">${escapeHtml(t("downloads.active"))}</h3>${active}${done}`;
}

export function renderDownloads() {
  return `
    <div class="emerald-page">
      <p class="eyebrow">${escapeHtml(t("eyebrow.downloads"))}</p>
      <h2 class="page-title">${escapeHtml(t("nav.downloads"))}</h2>
      <p class="page-subtitle">${escapeHtml(t("downloads.subtitle"))}</p>
      <div id="downloads-body">${renderDownloadsBody()}</div>
    </div>`;
}

export default renderDownloads;
