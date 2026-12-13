// Chạy trong utilityProcess: tải, kiểm SHA1, giải nén và cài game/Java tách khỏi
// tiến trình chính, để cửa sổ launcher không đơ và lỗi ở đây không kéo sập app.
const Module = require("module");

// utilityProcess không có `app`; các module dùng chung chỉ cần đường dẫn từ nó,
// nên tiến trình chính gửi sẵn qua biến môi trường.
const host = JSON.parse(process.env.N0_APP_INFO || "{}");
const electronShim = {
  app: {
    getPath: (name) => host.paths[name],
    getAppPath: () => host.appPath,
    getVersion: () => host.version,
    getName: () => host.name,
    isPackaged: host.isPackaged,
  },
  dialog: {},
};
const originalLoad = Module._load;
Module._load = function (request, ...rest) {
  return request === "electron"
    ? electronShim
    : originalLoad.call(this, request, ...rest);
};

require("../utils/logger");
const installer = require("./installer");

const OPERATIONS = {
  install: ([profile, gameDir, javaPath], onProgress) =>
    installer.installProfile(profile, gameDir, onProgress, javaPath),
  java: ([component, requiredMajor], onProgress) =>
    require("./javaManager").ensureJavaRuntime(component, onProgress, requiredMajor),
};

const send = (message) => process.parentPort.postMessage(message);

process.parentPort.on("message", async ({ data }) => {
  if (data.type === "cancel") return void installer.cancelInstall();
  try {
    const result = await OPERATIONS[data.op](data.args, (progress) =>
      send({ type: "progress", progress }),
    );
    send({ type: "result", result });
  } catch (e) {
    const errors = Array.isArray(e?.errors)
      ? e.errors.map((sub) => sub?.message || String(sub))
      : undefined;
    send({
      type: "error",
      error: { name: e?.name, message: e?.message || String(e), errors },
    });
  }
});
