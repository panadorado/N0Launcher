// modrinthCustom.js
//
// Các tinh chỉnh giao diện áp lên popup Modrinth (BrowserWindow riêng mở từ
// ModrinthHandlers.openBrowser). Mỗi hàm export nhận `modWin` và tự lo việc
// của mình — ModrinthHandlers.js chỉ cần gọi applyModrinthCustomizations(modWin)
// một lần duy nhất ở đúng chỗ (dom-ready / did-finish-load) thay vì gọi tay
// từng hàm rời rạc.

// ---------------------------------------------------------------------------
// 1. CSS: ẩn header gốc, banner quảng cáo hosting, footer; kéo giãn thanh tab
// ---------------------------------------------------------------------------
// Đổi biến màu của Modrinth sang theme launcher và vuông góc kiểu khối.
const THEME_CSS = `
  html, html.light-mode, html.dark-mode, html.oled-mode, html.retro-mode, :root[data-theme] {
    color-scheme: dark !important;
    --surface-1: #0b171a !important;
    --surface-2: #10252a !important;
    --surface-3: #13282b !important;
    --surface-4: #1b3233 !important;
    --surface-5: #29443e !important;
    --color-bg: #0b171a !important;
    --color-raised-bg: #13282b !important;
    --color-super-raised-bg: #1b3233 !important;
    --color-button-bg: #1b3233 !important;
    --color-divider: #29443e !important;
    --color-base: #c8d9d6 !important;
    --color-secondary: #8fa7a3 !important;
    --color-contrast: #e8f6f0 !important;
    --color-green: #43e69c !important;
    --color-brand: #43e69c !important;
    --color-brand-highlight: rgba(67, 230, 156, 0.22) !important;
    --color-accent-contrast: #06231a !important;
  }
  *, *::before, *::after { border-radius: 0 !important; }
  body { background: #0b171a !important; }
  button:not(#n0-modrinth-toolbar button) {
    box-shadow: inset 2px 2px 0 rgba(255,255,255,.1), inset -2px -2px 0 rgba(0,0,0,.35) !important;
  }
  input, select { border: 2px solid #050b0c !important; }
  ::-webkit-scrollbar { width: 10px; }
  ::-webkit-scrollbar-track { background: #0b171a; }
  ::-webkit-scrollbar-thumb { background: #29443e; border: 1px solid #050b0c; }

  #n0-modrinth-toolbar {
    position: fixed; top: 0; left: 0; right: 0; height: 42px; z-index: 999999;
    display: flex; align-items: center; gap: 8px; padding: 0 10px;
    background: #10252a; border-bottom: 2px solid #050b0c; color: #e8f6f0;
    font: 700 13px system-ui, sans-serif;
  }
  #n0-modrinth-toolbar button {
    width: 30px; height: 30px; cursor: pointer; color: #e8f6f0; background: #1b3233;
    border: 2px solid #050b0c;
    box-shadow: inset 2px 2px 0 rgba(255,255,255,.18), inset -2px -2px 0 rgba(0,0,0,.35);
  }
  #n0-modrinth-toolbar button:hover { background: #194338; color: #43e69c; }
  #n0-modrinth-toolbar span { margin-left: auto; color: #43e69c; }
`;

const HIDE_UI_CSS = `
  body > header:first-child,
  header.desktop-only {
    display: none !important;
  }

  /* Banner quảng cáo "Modrinth Hosting" + rail quảng cáo đi kèm */
  div.wrapper:has(a[href*="/hosting?plan"]) {
    display: none !important;
  }

  /* Thanh tab Mods/Resource Packs/... kéo full width thay vì co dạng pill */
  nav.rounded-full.w-fit.bg-bg-raised {
    width: 100% !important;
    justify-content: space-between !important;
  }

  footer {
    display: none !important;
  }

  /* Toàn bộ sidebar filter (Game version/Loader/Category/Environment/
  License/Depends on/Advanced exclusions) */
  aside[aria-label="Filters"] {
    display: none !important;
  }
`;

// ---------------------------------------------------------------------------
// 2. JS: toolbar Back/Forward/Reload nổi + ẩn nút "Filter results..." (mobile)
//    Gộp thành 1 script chạy 1 lần mỗi khi trang load xong, thay vì gọi
//    executeJavaScript() nhiều lần rời rạc.
// ---------------------------------------------------------------------------
const INJECT_UI_SCRIPT = `
  (function() {
    // --- Toolbar điều hướng nổi (chỉ tạo 1 lần, giữ nguyên qua các lần điều
    // hướng nội bộ nếu DOM không bị thay hoàn toàn) ---
    if (!document.getElementById('n0-modrinth-toolbar')) {
      const bar = document.createElement('div');
      bar.id = 'n0-modrinth-toolbar';
      bar.innerHTML = \`
        <button id="n0-btn-back">←</button>
        <button id="n0-btn-forward">→</button>
        <button id="n0-btn-reload">⟳</button>
        <span>N0Launcher · Modrinth</span>
      \`;
      document.body.style.marginTop = '42px';
      document.body.prepend(bar);

      // Gắn listener 1 lần duy nhất lúc tạo toolbar — tránh double-bind nếu
      // script này chạy lại nhiều lần trên cùng 1 DOM.
      document.getElementById('n0-btn-back')
        .addEventListener('click', () => console.log('__N0_NAV_BACK__'));
      document.getElementById('n0-btn-forward')
        .addEventListener('click', () => console.log('__N0_NAV_FORWARD__'));
      document.getElementById('n0-btn-reload')
        .addEventListener('click', () => console.log('__N0_NAV_RELOAD__'));
    }

    // --- Ẩn nút "Filter results..." (toggle mobile của sidebar filter) ---
    document.querySelectorAll('button').forEach((btn) => {
      if (btn.textContent.trim() === 'Filter results...') {
        btn.style.display = 'none';
      }
    });
  })();
`;

// Các tín hiệu console.log dùng làm cầu nối 1 chiều renderer -> main (popup
// này không có preload riêng nên không dùng được contextBridge).
const NAV_SIGNALS = {
  BACK: "__N0_NAV_BACK__",
  FORWARD: "__N0_NAV_FORWARD__",
  RELOAD: "__N0_NAV_RELOAD__",
};

/** Ẩn/chỉnh layout UI gốc của Modrinth. Gọi trên sự kiện 'dom-ready'. */
function hideModrinthChrome(modWin) {
  modWin.webContents.insertCSS(THEME_CSS + HIDE_UI_CSS).catch(() => {});
}

/** Tiêm toolbar điều hướng + ẩn nút filter mobile. Gọi trên 'did-finish-load'. */
function injectCustomUI(modWin) {
  modWin.webContents.executeJavaScript(INJECT_UI_SCRIPT).catch(() => {});
}

/**
 * Xử lý tín hiệu điều hướng gửi từ toolbar (qua console.log). Trả về 1
 * listener đã bind sẵn `modWin` — dùng trực tiếp cho webContents.on(), không
 * cần bọc closure thủ công ở nơi gọi.
 */
function createNavConsoleListener(modWin) {
  return (_event, _level, message) => {
    switch (message) {
      case NAV_SIGNALS.BACK:
        if (modWin.webContents.canGoBack()) modWin.webContents.goBack();
        break;
      case NAV_SIGNALS.FORWARD:
        if (modWin.webContents.canGoForward()) modWin.webContents.goForward();
        break;
      case NAV_SIGNALS.RELOAD:
        modWin.webContents.reload();
        break;
    }
  };
}

/**
 * Đăng ký toàn bộ tinh chỉnh UI cho 1 popup Modrinth — gọi 1 lần duy nhất
 * ngay sau khi tạo modWin, thay vì gọi tay từng hàm + tự đăng ký listener
 * ở ModrinthHandlers.js.
 */
function applyModrinthCustomizations(modWin) {
  modWin.webContents.on("dom-ready", () => hideModrinthChrome(modWin));
  modWin.webContents.on("did-finish-load", () => injectCustomUI(modWin));
  modWin.webContents.on("console-message", createNavConsoleListener(modWin));
}

module.exports = {
  applyModrinthCustomizations,
  // Export lẻ để dùng riêng nếu cần (test, hoặc gọi thủ công ở chỗ khác)
  hideModrinthChrome,
  injectCustomUI,
  createNavConsoleListener,
};
