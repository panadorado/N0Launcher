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
      bar.style.cssText =
        'position:fixed;top:0;left:0;right:0;height:40px;background:#18181b;' +
        'display:flex;align-items:center;gap:8px;padding:0 10px;' +
        'z-index:999999;box-shadow:0 1px 4px rgba(0,0,0,.4);';
      bar.innerHTML = \`
        <button id="n0-btn-back" style="width:28px;height:28px;border:none;border-radius:6px;background:#27272a;color:#fff;cursor:pointer;">←</button>
        <button id="n0-btn-forward" style="width:28px;height:28px;border:none;border-radius:6px;background:#27272a;color:#fff;cursor:pointer;">→</button>
        <button id="n0-btn-reload" style="width:28px;height:28px;border:none;border-radius:6px;background:#27272a;color:#fff;cursor:pointer;">⟳</button>
      \`;
      document.body.style.marginTop = '40px';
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
  modWin.webContents.insertCSS(HIDE_UI_CSS).catch(() => {});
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
