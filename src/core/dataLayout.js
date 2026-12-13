// Bố cục Windows: <cha>\\app chứa launcher, <cha>\\data chứa Minecraft.
const fs = require("fs");
const path = require("path");
const { app, dialog } = require("electron");

// Chỉ những mục này được coi là dữ liệu game khi phải gom từ thư mục cha.
const GAME_ENTRIES = [
  "assets", "libraries", "versions", "mods", "instances", "saves",
  "resourcepacks", "shaderpacks", "resources", "config", "defaultconfigs",
  "logs", "crash-reports", "screenshots", "natives", "server-resource-packs",
  "options.txt", "servers.dat", "servers.dat_old", "usercache.json",
  "usernamecache.json", "launcher_profiles.json",
];

function getLayout() {
  if (!app.isPackaged || process.platform !== "win32") return null;
  const appDir = path.dirname(app.getPath("exe"));
  if (path.basename(appDir).toLowerCase() !== "app") return null;
  const parentDir = path.dirname(appDir);
  return { appDir, parentDir, dataDir: path.join(parentDir, "data") };
}

// Thư mục game mặc định cho người dùng mới; null = dùng mặc định cũ.
function getDefaultDataDir() {
  const layout = getLayout();
  if (!layout) return null;
  try {
    fs.mkdirSync(layout.dataDir, { recursive: true });
    return layout.dataDir;
  } catch (e) {
    return null; // không có quyền ghi (vd. Program Files)
  }
}

function isEmpty(target) {
  if (!fs.existsSync(target)) return true;
  return fs.statSync(target).isDirectory() && fs.readdirSync(target).length === 0;
}

// Danh sách [nguồn, đích] cần đổi tên; null = dữ liệu không nằm trong thư mục cha.
function planMove(root, { appDir, parentDir, dataDir }) {
  if (!root) return null;
  const current = path.resolve(root);
  const relative = path.relative(parentDir, current);
  if (relative.startsWith("..") || path.isAbsolute(relative)) return null;
  const first = relative.split(path.sep)[0].toLowerCase();
  if (first === "data" || current.startsWith(appDir)) return null;

  const names = relative
    ? fs.readdirSync(current)
    : GAME_ENTRIES.filter((name) => fs.existsSync(path.join(current, name)));
  return names.map((name) => [
    path.join(current, name),
    path.join(dataDir, name),
  ]);
}

// Đổi tên trong cùng ổ đĩa nên tức thì; lỗi giữa chừng thì trả lại như cũ.
function moveAll(moves, afterMove) {
  const done = [];
  try {
    for (const [from, to] of moves) {
      if (fs.existsSync(to)) fs.rmdirSync(to); // chỉ xoá được thư mục rỗng
      fs.renameSync(from, to);
      done.push([from, to]);
    }
    afterMove();
  } catch (e) {
    for (const [from, to] of done.reverse()) fs.renameSync(to, from);
    throw e;
  }
}

// Gọi trước khi mở cửa sổ. Luôn hỏi trước, không tự ý chuyển dữ liệu.
function offerDataMigration(loadConfig, saveConfig) {
  const layout = getLayout();
  if (!layout) return;
  try {
    const config = loadConfig();
    if (config.dataMoveDeclined) return;
    const moves = planMove(config.root, layout);
    if (!moves || moves.length === 0) return;

    const choice = dialog.showMessageBoxSync({
      type: "question",
      title: "N0Launcher",
      message: "Chuyển dữ liệu Minecraft vào thư mục data?",
      detail: `Từ: ${config.root}\nĐến: ${layout.dataDir}\n\nHãy đóng Minecraft trước khi chuyển.`,
      buttons: ["Chuyển", "Để nguyên"],
      defaultId: 0,
      cancelId: 1,
      noLink: true,
    });
    if (choice !== 0) {
      config.dataMoveDeclined = true;
      saveConfig(config);
      return;
    }

    const clash = moves.find(([, to]) => !isEmpty(to));
    if (clash) throw new Error(`Đã có dữ liệu ở ${clash[1]}`);

    fs.mkdirSync(layout.dataDir, { recursive: true });
    moveAll(moves, () => {
      if (!saveConfig({ ...config, root: layout.dataDir })) {
        throw new Error("Không lưu được cấu hình");
      }
    });
  } catch (e) {
    dialog.showErrorBox(
      "N0Launcher",
      `Chưa chuyển được dữ liệu, mọi thứ giữ nguyên chỗ cũ.\n\n${e.message}`,
    );
  }
}

module.exports = { getLayout, getDefaultDataDir, planMove, offerDataMigration };
