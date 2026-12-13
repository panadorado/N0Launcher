// Tạo sẵn (hoặc dùng lại) đúng 1 bản release nháp trước khi electron-builder
// upload. Nếu để electron-builder tự tạo, các file được tải song song có thể
// mỗi luồng tạo một bản nháp riêng (file .blockmap bị tách khỏi .exe).
const { version, build } = require("../package.json");

async function main() {
  const token = process.env.GH_TOKEN;
  if (!token) throw new Error("Chưa có GH_TOKEN.");

  const { owner, repo } = build.publish;
  const tag = `v${version}`; // trùng quy ước tag mặc định của electron-builder

  async function github(path, options = {}) {
    const res = await fetch(
      `https://api.github.com/repos/${owner}/${repo}${path}`,
      {
        ...options,
        headers: {
          Accept: "application/vnd.github+json",
          Authorization: `Bearer ${token}`,
        },
      },
    );
    if (!res.ok) {
      const hint =
        res.status === 403 || res.status === 404
          ? " Token cần quyền Contents: Read and write trên repo này."
          : "";
      throw new Error(`GitHub trả về HTTP ${res.status}.${hint}`);
    }
    return res.json();
  }

  const matches = (await github("/releases?per_page=100")).filter(
    (r) => r.tag_name === tag || r.tag_name === version,
  );

  if (matches.length > 1) {
    throw new Error(
      `Đang có ${matches.length} release cho ${version}. Hãy xoá các bản thừa trên GitHub rồi chạy lại.`,
    );
  }
  if (matches.length === 1) {
    if (!matches[0].draft) {
      throw new Error(
        `Phiên bản ${version} đã phát hành. Hãy tăng version trong package.json.`,
      );
    }
    console.log(`Dùng lại bản nháp ${version} đã có.`);
    return;
  }

  await github("/releases", {
    method: "POST",
    body: JSON.stringify({ tag_name: tag, name: version, draft: true }),
  });
  console.log(`Đã tạo bản nháp ${version}.`);
}

main().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
