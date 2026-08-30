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
];

async function copyMainFiles() {
  console.log("📁 Đang copy main, preload & core...");

  for (const { src, dest } of srcArrCopy) {
    await fs.copy(src, dest, { overwrite: true });
  }

  console.log("✅ Copy thành công!");
}

copyMainFiles().catch(console.error);
