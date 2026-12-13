// Tải văn bản qua dịch vụ mạng của launcher (dùng proxy trong Cài đặt). Chạy ở
// main process nên không vướng CORS và không phải nới lỏng web security.
const { resolveUndici } = require("../core/network");

// Cùng bản undici với dispatcher (proxy) của launcher.
const { request } = resolveUndici();

const MAX_BYTES = 8 * 1024 * 1024;

function createFetchText(getDispatcher) {
  return async function fetchText(url) {
    const res = await request(url, {
      dispatcher: getDispatcher(),
      headers: { "user-agent": "N0Launcher (https://github.com/panadorado/N0Launcher)" },
      signal: AbortSignal.timeout(12_000),
    });
    const chunks = [];
    let size = 0;
    for await (const chunk of res.body) {
      size += chunk.length;
      if (size > MAX_BYTES) throw new Error("response too large");
      chunks.push(chunk);
    }
    return { status: res.statusCode, body: Buffer.concat(chunks).toString("utf8") };
  };
}

module.exports = { createFetchText };
