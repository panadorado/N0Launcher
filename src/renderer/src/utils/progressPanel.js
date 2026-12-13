// Thanh tiến trình kiểu EmeraldLauncher v1.1, dùng chung cho trang chủ, sidebar
// và trang Tải xuống. Chỉ hiển thị dữ liệu thật trong activity.js.
import { escapeHtml } from "./html.js";
import { t } from "../i18n/index.js";
import { activity } from "./activity.js";

function view() {
  const task = activity.current || activity.last;
  if (!task) return null;
  let status = task.status || task.phase;
  if (status === "done") status = "completed";
  else if (status === "error") status = "failed";
  else if (!["preparing", "installing", "downloading", "extracting", "cancelled"].includes(status))
    status = "downloading";
  const percent = status === "completed" ? 100 : task.percent ?? null;
  return { task, status, percent, running: !!activity.current };
}

// Ô hotbar: mỗi giai đoạn đã đi qua chiếm một ô, ô còn lại để trống.
const SLOTS = 5;
const STAGE_ICONS = {
  preparing: "fa-compass",
  downloading: "fa-download",
  installing: "fa-hammer",
  extracting: "fa-box-open",
};

function hotbar(task, status, running) {
  const stages = task.stages?.length ? task.stages : [running ? status : "downloading"];
  return Array.from({ length: Math.max(SLOTS, stages.length) }, (_, i) => {
    const stage = stages[i];
    if (!stage) return `<li class="xp-slot" aria-hidden="true"></li>`;
    const last = i === stages.length - 1;
    const state = !last || status === "completed" ? "done" : status === "failed" ? "failed" : running ? "active" : "stopped";
    const name = escapeHtml(t(`progress.${stage}`));
    return `<li class="xp-slot xp-slot-${state}" title="${name}" aria-label="${name}"><i class="fas ${STAGE_ICONS[stage] || "fa-cube"}"></i></li>`;
  }).join("");
}

export function renderProgressPanel() {
  const v = view();
  if (!v) return "";
  const { task, status, percent, running } = v;
  const launcher = task.source === "launcher";
  const canCancel = running && launcher && status !== "extracting";
  const canRetry = !running && launcher && (status === "failed" || status === "cancelled");
  const unknown = percent === null && running;

  return `<section class="xp-hud ep-${status}">
    <ol class="xp-hotbar">${hotbar(task, status, running)}</ol>
    <div class="xp-main">
      <div class="xp-head">
        <strong>${escapeHtml(t(`progress.${status}`))}</strong>
        <span>${escapeHtml(task.instanceName || "")}</span>
        <b class="xp-level">${percent === null ? "" : `${Math.round(percent)}%`}</b>
      </div>
      <div class="xp-bar${unknown ? " xp-unknown" : ""}" role="progressbar" aria-valuemin="0" aria-valuemax="100"${percent === null ? "" : ` aria-valuenow="${Math.round(percent)}"`}>
        <div style="width:${unknown ? 25 : percent ?? 0}%"></div>
      </div>
      <div class="xp-file">${escapeHtml(task.label)}</div>
      ${task.error ? `<div class="xp-error">${escapeHtml(task.error)}</div>` : ""}
    </div>
    <div class="xp-actions">
      ${canCancel ? `<button type="button" data-ep="cancel">${escapeHtml(t("common.cancel"))}</button>` : ""}
      ${canRetry ? `<button type="button" data-ep="retry">${escapeHtml(t("progress.retry"))}</button>` : ""}
      ${running ? "" : `<button type="button" data-ep="dismiss">${escapeHtml(t("common.close"))}</button>`}
    </div>
  </section>`;
}

function fill(id, html) {
  const el = document.getElementById(id);
  // Chỉ ghi lại khi nội dung đổi để nút không bị thay giữa chừng lúc đang bấm.
  if (el && el.__html !== html) {
    el.innerHTML = html;
    el.__html = html;
  }
}

export function renderProgress() {
  fill("progress-dock", renderProgressPanel());
}

export function initProgress({ onCancel, onRetry, onDismiss }) {
  const actions = { cancel: onCancel, retry: onRetry, dismiss: onDismiss };
  document.addEventListener("click", (event) => {
    const button = event.target.closest("[data-ep]");
    if (!button) return;
    actions[button.dataset.ep]?.();
    renderProgress();
    document.dispatchEvent(new CustomEvent("progress:changed"));
  });
}
