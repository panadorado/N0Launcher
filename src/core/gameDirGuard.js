// Thư mục game không được nằm trong thư mục cài launcher: cập nhật hoặc gỡ cài
// đặt có thể xoá mất dữ liệu ở đó.
const path = require("path");
const { app, dialog } = require("electron");

function isInsideInstallDir(dir) {
  if (!dir || !app.isPackaged || process.platform !== "win32") return false;
  const installDir = path.dirname(app.getPath("exe"));
  const relative = path.relative(installDir, path.resolve(dir));
  // "" = chính thư mục cài; đường dẫn không đi ra ngoài = thư mục con.
  return !relative.startsWith("..") && !path.isAbsolute(relative);
}

function warnUnsafeGameDir(parent, dir) {
  return dialog.showMessageBox(parent, {
    type: "warning",
    title: "N0Launcher",
    message: "Thư mục game đang nằm trong thư mục cài launcher.",
    detail: `${dir}\n\nCập nhật hoặc gỡ launcher có thể xoá mất dữ liệu ở đây. Hãy chuyển dữ liệu sang thư mục khác rồi chọn lại trong Cài đặt.`,
  });
}

module.exports = { isInsideInstallDir, warnUnsafeGameDir };
