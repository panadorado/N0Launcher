// import tailwind from '@tailwindcss/vite';
import { defineConfig } from "vite";
import path from "path";
import { fileURLToPath } from "url";

// File ESM không có sẵn __dirname.
const __dirname = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  // plugins: [ tailwind({ optimize: false }) ],
  root: "src/renderer",
  base: "./",
  build: {
    chunkSizeWarningLimit: 1500,
    outDir: "../../dist/renderer",
    emptyOutDir: true,
    // Chỉ chạy trong Chromium của Electron, không cần hạ cấp cú pháp.
    target: "chrome140",
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "src/renderer"),
    },
  },
});
