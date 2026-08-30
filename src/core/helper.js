const path = require("path");

// Modern Forge/NeoForge (1.17+) yêu cầu chạy qua JPMS module path (-p) để
// cpw.mods.bootstraplauncher resolve được module securejarhandler. Bản
// minecraft-launcher-core đang dùng KHÔNG đọc arguments.jvm từ version JSON
// (chỉ đọc arguments.game trong getLaunchOptions), nên phải tự trích xuất
// và thay placeholder rồi bơm qua customArgs.
function evaluatesForCurrentOs(rules) {
  if (!rules || !rules.length) return true;
  const platform =
    process.platform === "win32"
      ? "windows"
      : process.platform === "darwin"
        ? "osx"
        : "linux";
  let allowed = false;
  for (const rule of rules) {
    const osMatch = !rule.os || !rule.os.name || rule.os.name === platform;
    if (osMatch) allowed = rule.action === "allow";
  }
  return allowed;
}

// ---------------------------------------------------------------------------
// Danh sách flag JVM liên quan tới JPMS (Java Platform Module System) mà
// modlauncher/BootstrapLauncher (BSL) của Forge/NeoForge hiện đại (1.17+)
// cần để chạy đúng qua module-path (-p) thay vì classpath (-cp) thông
// thường. Áp dụng chung cho MỌI phiên bản MC dùng cùng cơ chế BSL này
// (1.17 → hiện tại), KHÔNG hardcode riêng cho 1.20.x, để tránh sửa 1 bản
// lại hỏng các bản khác — chỉ cần đọc đúng field "arguments.jvm" mà chính
// Forge/NeoForge installer đã sinh ra trong version JSON là đủ.
// ---------------------------------------------------------------------------
const JPMS_MODULE_PATH_FLAGS = new Set([
  "-p",
  "--module-path",
  "--add-modules",
  "--add-opens",
  "--add-exports",
  "--add-reads",
]);

// Các placeholder KHÔNG được đưa vào customArgs vì:
//  - ${classpath}: MCLC tự dựng classpath riêng qua -cp, dùng lại giá trị
//    này sẽ trùng lặp / sai đường dẫn.
//  - ${natives_directory}, ${launcher_name}, ${launcher_version}: MCLC đã
//    tự set các flag tương ứng (-Djava.library.path, -Dminecraft.launcher.*)
//    theo cách riêng của nó, nên bỏ qua để tránh set 2 lần / set sai giá trị
//    (vì hàm này không có sẵn dữ liệu để thay các placeholder đó).
const SKIPPED_PLACEHOLDERS = [
  "${classpath}",
  "${natives_directory}",
  "${launcher_name}",
  "${launcher_version}",
];

/**
 * Kiểm tra 1 flag JVM (đã tách phần trước dấu "=") có cần được giữ lại để
 * đưa vào customArgs hay không.
 *
 * Gồm 2 nhóm:
 *  1. Flag JPMS module-path/opens/exports (bắt buộc để BSL resolve module).
 *  2. Flag hệ thống "-D..." (system property) — QUAN TRỌNG: đây chính là
 *     nhóm bị thiếu trước đây, gây lỗi kiểu:
 *       "Module accesstransformers reads more than one module named
 *        cpw.mods.bootstraplauncher"
 *     Lý do: BSL đọc toàn bộ jar trên classpath (-cp) và tự biến MỖI jar
 *     thành 1 module trong layer "MC-BOOTSTRAP", TRỪ những jar nằm trong
 *     system property "-DignoreList=..." (mặc định BSL chỉ tự bỏ qua các
 *     jar tên bắt đầu bằng "asm" hoặc "securejarhandler"). Version JSON
 *     chính thức của Forge/NeoForge luôn tự kèm theo "-DignoreList=..." và
 *     "-DmergeModules=..." trong arguments.jvm để báo cho BSL biết những
 *     jar nào (bootstraplauncher, JarJarFileSystems, các lib module-path
 *     khác...) đã tồn tại ở module-path (-p) rồi, không được tạo module
 *     trùng nữa từ classpath. Trước đây hàm này lọc theo whitelist chỉ gồm
 *     flag JPMS nên mọi "-D..." đều bị loại bỏ âm thầm → BSL tạo module
 *     "cpw.mods.bootstraplauncher" thứ 2 từ jar trên classpath → xung đột.
 *  Các placeholder chưa resolve được (natives_directory, classpath, ...)
 *  đã bị loại ở bước gọi trước đó nên ở đây có thể an toàn nhận mọi "-D".
 */
function isRelevantModularJvmFlag(flag) {
  if (JPMS_MODULE_PATH_FLAGS.has(flag)) return true;
  if (flag.startsWith("--add-")) return true;
  if (flag.startsWith("-D")) return true;
  return false;
}

function buildForgeModulePathArgs(resolvedVersion, gameDir) {
  const jvmArgs = resolvedVersion?.arguments?.jvm;
  if (!Array.isArray(jvmArgs)) return [];

  const librariesDir = path.join(gameDir, "libraries");
  const placeholders = {
    "${library_directory}": librariesDir,
    "${classpath_separator}": path.delimiter,
    "${version_name}": resolvedVersion.id,
  };

  const substitute = (str) =>
    Object.entries(placeholders).reduce(
      (s, [k, v]) => s.split(k).join(String(v)),
      str,
    );

  // 1. Flatten toàn bộ args (xử lý rules theo OS hiện tại)
  const flat = [];
  for (const entry of jvmArgs) {
    let value = entry;
    if (entry && typeof entry === "object") {
      if (!evaluatesForCurrentOs(entry.rules)) continue;
      value = entry.value;
    }
    if (Array.isArray(value)) {
      for (const v of value)
        if (typeof v === "string") flat.push(substitute(v));
    } else if (typeof value === "string") {
      flat.push(substitute(value));
    }
  }

  // 2. Lấy các flag JPMS/module-bootstrap liên quan + value đi kèm (nếu có)
  const result = [];
  for (let i = 0; i < flat.length; i++) {
    const arg = flat[i];

    if (SKIPPED_PLACEHOLDERS.some((ph) => arg.includes(ph))) {
      continue;
    }

    // Dạng "--flag=value" hoặc "-Dkey=value"
    if (arg.includes("=")) {
      const flag = arg.split("=")[0];
      if (isRelevantModularJvmFlag(flag)) {
        result.push(arg);
      }
      continue;
    }

    // Flag đứng riêng, value nằm ở token kế tiếp (vd: "-p" "<path>")
    if (isRelevantModularJvmFlag(arg)) {
      result.push(arg);
      if (i + 1 < flat.length && !flat[i + 1].startsWith("-")) {
        result.push(flat[i + 1]);
        i++;
      }
    }
  }

  // 3. Bắt buộc có --add-modules ALL-MODULE-PATH nếu version JSON có -p mà
  //    lại thiếu --add-modules (một số bản modloader cũ hơn không tự kèm).
  const hasAddModules = result.some(
    (a, idx) =>
      a === "--add-modules" ||
      a.startsWith("--add-modules=") ||
      result[idx - 1] === "--add-modules",
  );
  const hasModulePath = result.some(
    (a) => a === "-p" || a.startsWith("-p=") || a === "--module-path",
  );
  if (!hasAddModules && hasModulePath) {
    result.push("--add-modules", "ALL-MODULE-PATH");
  }

  // 4. Đảm bảo "-DignoreList" luôn phủ đủ các jar đang nằm trên module-path.
  //    Không phụ thuộc hoàn toàn vào việc version JSON của Forge/NeoForge có
  //    tự kèm "-DignoreList" đầy đủ hay không (một số bản installer có thể
  //    thiếu/sai) — tự suy ra danh sách tên file jar ngay từ giá trị "-p"
  //    vừa trích xuất ở trên rồi gộp vào, để BootstrapLauncher chắc chắn bỏ
  //    qua các jar này khi quét classpath (tránh tạo module trùng tên, xem
  //    giải thích chi tiết ở isRelevantModularJvmFlag()).
  if (hasModulePath) {
    const modulePathValue = (() => {
      for (let i = 0; i < result.length; i++) {
        if (result[i] === "-p" || result[i] === "--module-path") {
          return result[i + 1] || "";
        }
        if (result[i].startsWith("-p=")) return result[i].slice(3);
      }
      return "";
    })();

    const jarBaseNames = modulePathValue
      .split(path.delimiter)
      .filter(Boolean)
      .map((p) => path.basename(p));

    if (jarBaseNames.length) {
      const ignoreListIdx = result.findIndex((a) =>
        a.startsWith("-DignoreList="),
      );
      if (ignoreListIdx === -1) {
        result.push(`-DignoreList=${jarBaseNames.join(",")}`);
      } else {
        const existing = new Set(
          result[ignoreListIdx].slice("-DignoreList=".length).split(","),
        );
        for (const name of jarBaseNames) existing.add(name);
        result[ignoreListIdx] =
          `-DignoreList=${Array.from(existing).join(",")}`;
      }
    }
  }

  if (result.length) {
    console.log("[N0] Forge module-path JVM args:", result.join(" "));
  }
  return result;
}

module.exports = {
  evaluatesForCurrentOs,
  buildForgeModulePathArgs,
};
