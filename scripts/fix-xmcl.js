// Một số gói @xmcl được phát hành lỗi: "main" trỏ tới ./index.ts (không có trong
// gói) thay vì ./dist/index.js, khiến launcher văng "Cannot find module".
const fs = require("fs");
const path = require("path");

const broken = [];
let fixed = 0;

function scan(modulesDir) {
  if (!fs.existsSync(modulesDir)) return;
  for (const name of fs.readdirSync(modulesDir)) {
    if (name.startsWith(".")) continue;
    const dir = path.join(modulesDir, name);
    if (name.startsWith("@")) {
      scan(dir);
      continue;
    }
    scan(path.join(dir, "node_modules"));
    if (path.basename(modulesDir) !== "@xmcl") continue;

    const file = path.join(dir, "package.json");
    const pkg = JSON.parse(fs.readFileSync(file, "utf8"));
    if (!pkg.main || !pkg.main.endsWith(".ts")) continue;
    if (!fs.existsSync(path.join(dir, "dist", "index.js"))) {
      broken.push(dir);
      continue;
    }
    pkg.main = "./dist/index.js";
    if (fs.existsSync(path.join(dir, "dist", "index.mjs"))) {
      pkg.module = "./dist/index.mjs";
    }
    pkg.types = "./dist/index.d.ts";
    fs.writeFileSync(file, JSON.stringify(pkg, null, 2) + "\n");
    fixed++;
    console.log(`[fix-xmcl] ${pkg.name}@${pkg.version} -> dist/index.js`);
  }
}

scan(path.join(__dirname, "..", "node_modules"));
console.log(`[fix-xmcl] đã sửa ${fixed} gói`);
if (broken.length) {
  console.error("[fix-xmcl] thiếu dist/index.js:", broken.join(", "));
  process.exit(1);
}
