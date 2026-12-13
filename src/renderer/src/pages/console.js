import { escapeHtml } from "../utils/html.js";
import { t } from "../i18n/index.js";
import { activity } from "../utils/activity.js";

export function formatLogs() {
  return activity.logs
    .map((e) => `[${e.time.toLocaleTimeString()}] [${e.level}] ${e.text}`)
    .join("\n");
}

export function renderConsole() {
  return `
    <div class="emerald-page">
      <p class="eyebrow">${escapeHtml(t("eyebrow.console"))}</p>
      <h2 class="page-title">${escapeHtml(t("nav.console"))}</h2>
      <p class="page-subtitle">${escapeHtml(t("console.subtitle"))}</p>
      <div class="console-actions">
        <button type="button" class="btn-ghost" onclick="window.copyConsole()">
          <i class="fas fa-copy"></i> ${escapeHtml(t("console.copy"))}
        </button>
        <button type="button" class="btn-ghost" onclick="window.clearConsole()">
          <i class="fas fa-trash"></i> ${escapeHtml(t("console.clear"))}
        </button>
      </div>
      <pre class="console-output" id="console-output">${escapeHtml(formatLogs() || t("console.empty"))}</pre>
    </div>`;
}

export default renderConsole;
