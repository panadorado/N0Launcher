import { t } from "../i18n/index.js";

// Gắn 3 nút của thanh tiêu đề tự vẽ.
export function initWindowControls(api = window.api?.window) {
  const root = document.getElementById("window-controls");
  if (!root || !api) return;
  document.body.classList.add(`platform-${api.platform}`);

  let maximized = false;
  const setMaximized = (value) => {
    maximized = !!value;
    root.classList.toggle("is-maximized", maximized);
  };
  api.isMaximized().then(setMaximized);
  api.onMaximizedChange(setMaximized);

  for (const button of root.querySelectorAll("button")) {
    const action = button.dataset.window;
    button.addEventListener("click", () =>
      action === "maximize" ? api.toggleMaximize() : api[action](),
    );
    // Đặt chú thích lúc rê chuột để luôn đúng ngôn ngữ đang chọn.
    button.addEventListener("mouseenter", () => {
      const key = action === "maximize" && maximized ? "restore" : action;
      button.title = t(`window.${key}`);
    });
  }
}
