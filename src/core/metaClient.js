// Gửi việc parse sang 1 worker thread để tiến trình chính (và cửa sổ launcher)
// không bị khựng. Worker được tắt khi rảnh để trả lại RAM.
const path = require("path");
const { Worker } = require("worker_threads");

const IDLE_MS = 30_000;

let worker = null;
let workerBroken = false;
let idleTimer = null;
let nextId = 0;
const pending = new Map(); // id -> { resolve, reject, method, args }

function runLocal({ method, args, resolve, reject }) {
  require("./metaParser")[method](...args).then(resolve, reject);
}

function fallBack(error) {
  console.error("[meta] Worker lỗi, parse ngay trên tiến trình chính:", error);
  workerBroken = true;
  worker = null;
  const jobs = [...pending.values()];
  pending.clear();
  jobs.forEach(runLocal);
}

function scheduleIdleStop() {
  if (pending.size) return;
  idleTimer = setTimeout(() => {
    const idle = worker;
    worker = null;
    idle?.terminate();
  }, IDLE_MS);
  idleTimer.unref?.();
}

function startWorker() {
  const created = new Worker(path.join(__dirname, "metaWorker.js"));
  created.on("message", ({ id, result, error }) => {
    const job = pending.get(id);
    if (!job) return;
    pending.delete(id);
    if (error) job.reject(new Error(error));
    else job.resolve(result);
    scheduleIdleStop();
  });
  created.on("error", fallBack);
  created.on("exit", (code) => {
    // Tự tắt khi rảnh thì `worker` đã được gỡ trước, không tính là lỗi.
    if (worker === created) fallBack(new Error(`worker exit ${code}`));
  });
  created.unref();
  return created;
}

function run(method, ...args) {
  return new Promise((resolve, reject) => {
    const job = { method, args, resolve, reject };
    if (workerBroken) return runLocal(job);
    clearTimeout(idleTimer);
    try {
      worker ||= startWorker();
    } catch (e) {
      fallBack(e);
      return runLocal(job);
    }
    const id = ++nextId;
    pending.set(id, job);
    worker.postMessage({ id, method, args });
  });
}

module.exports = {
  readModMetadata: (fullPath, loader) =>
    run("readModMetadata", fullPath, loader),
  readPack: (fullPath) => run("readPack", fullPath),
};
