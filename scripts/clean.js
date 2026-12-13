// Dọn sản phẩm build cũ để không tích rác.
//   node scripts/clean.js            xoá dist/
//   node scripts/clean.js --release  xoá thêm trong release/: thư mục *-unpacked,
//                                    builder-*.yml/yaml và bộ cài của phiên bản KHÁC
// Bộ cài cùng phiên bản hiện tại được giữ (vd. build Windows rồi build Linux).
// Tệp/thư mục không nhận ra thì không đụng tới.
const fs = require("fs");
const path = require("path");
const { version } = require("../package.json");

const root = path.resolve(__dirname, "..");

function remove(target) {
  try {
    fs.rmSync(target, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 });
    console.log(`Đã xoá ${path.relative(root, target)}`);
  } catch (e) {
    console.error(
      `Không xoá được ${path.relative(root, target)} (${e.code}). Hãy tắt N0Launcher đang chạy từ thư mục này rồi thử lại.`,
    );
    process.exit(1);
  }
}

function isOldArtifact(file) {
  if (/^builder-.*\.ya?ml$/.test(file)) return true;
  if (/^latest.*\.yml$/.test(file)) {
    const text = fs.readFileSync(path.join(root, "release", file), "utf8");
    return /^version:\s*(\S+)/m.exec(text)?.[1] !== version;
  }
  if (!/\.(exe|msi|blockmap|AppImage|deb|rpm|dmg|zip)$/.test(file)) return false;
  const found = /\d+\.\d+\.\d+/.exec(file)?.[0];
  return !!found && found !== version;
}

const dist = path.join(root, "dist");
if (fs.existsSync(dist)) remove(dist);

const release = path.join(root, "release");
if (process.argv.includes("--release") && fs.existsSync(release)) {
  for (const entry of fs.readdirSync(release, { withFileTypes: true })) {
    const old = entry.isDirectory()
      ? /^(win|linux|mac)(-[a-z0-9]+)?-unpacked$|^mac(-arm64|-universal)?$/.test(entry.name)
      : isOldArtifact(entry.name);
    if (old) remove(path.join(release, entry.name));
  }
}
