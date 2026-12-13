const { parentPort } = require("worker_threads");
const parser = require("./metaParser");

parentPort.on("message", async ({ id, method, args }) => {
  try {
    parentPort.postMessage({ id, result: await parser[method](...args) });
  } catch (e) {
    parentPort.postMessage({ id, error: e?.message || String(e) });
  }
});
