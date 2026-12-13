// Tải hàng nghìn file sinh ra hàng nghìn sự kiện; gửi hết sang giao diện làm
// launcher giật. Cùng một giai đoạn chỉ chuyển tiếp tối đa 10 lần mỗi giây.
const NOISY = new Set(["downloading", "extracting", "installing", "running"]);

function throttleProgress(send, interval = 100, now = Date.now) {
  let lastPhase = null;
  let lastTime = 0;
  return (progress) => {
    const time = now();
    if (
      NOISY.has(progress.phase) &&
      progress.phase === lastPhase &&
      progress.percent !== 100 &&
      time - lastTime < interval
    )
      return;
    lastPhase = progress.phase;
    lastTime = time;
    send(progress);
  };
}

module.exports = { throttleProgress };
