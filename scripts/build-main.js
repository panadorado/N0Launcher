const fs = require("fs-extra");

const srcArrCopy = [
  { src: "src/main", dest: "dist/main" },
  { src: "src/preload", dest: "dist/preload" },
  { src: "src/core", dest: "dist/core" },
  { src: "src/controller", dest: "dist/controller" },
  { src: "src/utils", dest: "dist/utils" },
  { src: "src/i18n", dest: "dist/i18n" },
  { src: "src/services", dest: "dist/services" },
  {
    src: "src/renderer/assets/N0Launcher.png",
    dest: "dist/assets/N0Launcher.png",
  },
  {
    src: "src/renderer/assets/N0Launcher.ico",
    dest: "dist/assets/N0Launcher.ico",
  },
  {
    src: "src/renderer/assets/N0Launcher.png",
    dest: "dist/assets/icon.png",
  },
  {
    src: "src/renderer/assets/N0Launcher.ico",
    dest: "dist/assets/icon.ico",
  },
  {
    src: "src/renderer/assets/modrinth.png",
    dest: "dist/assets/modrinth.png",
  },
];

async function copyMainFiles() {
  console.log("📁 Đang copy main, preload & core...");
  const started = Date.now();

  await Promise.all(
    srcArrCopy.map(async ({ src, dest }) => {
      // Xoá đích trước để file đã bỏ trong src không còn sót lại trong bản
      // đóng gói. (dist/renderer do Vite tự dọn, không nằm trong danh sách.)
      await fs.remove(dest);
      await fs.copy(src, dest);
    }),
  );

  console.log(`✅ Copy thành công! (${Date.now() - started}ms)`);
}

copyMainFiles().catch((e) => {
  console.error(e);
  process.exit(1); // dừng build thay vì đóng gói bản thiếu file
});
