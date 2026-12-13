// Lịch sử hoạt động trong phiên chạy hiện tại, dùng cho trang Tải xuống và
// Nhật ký. Chỉ ghi sự kiện thật mà renderer nhận được, không lưu ra đĩa.
const MAX_LOG = 500;
const MAX_HISTORY = 30;

export const activity = { logs: [], history: [], current: null, last: null };
const listeners = new Set();

export function subscribe(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function emit() {
  listeners.forEach((listener) => listener());
}

export function log(level, message) {
  const text = String(message?.message ?? message ?? "");
  if (!text) return;
  activity.logs.push({ time: new Date(), level, text });
  if (activity.logs.length > MAX_LOG) activity.logs.shift();
  emit();
}

// Cập nhật tác vụ đang chạy; chỉ ghi nhật ký khi đổi giai đoạn, không theo %.
// source "launcher" (tải/cài game) giữ thêm danh sách các giai đoạn đã đi qua;
// percent = null nghĩa là chưa biết tiến độ.
export function updateTask(label, percent, phase, source = "download", extra = {}) {
  const same = activity.current?.source === source ? activity.current : null;
  if (same?.phase !== phase) log("INFO", label);
  const stages = same?.stages ?? [];
  if (source === "launcher" && !stages.includes(phase)) stages.push(phase);
  activity.current = {
    ...same,
    ...extra,
    label,
    phase,
    source,
    stages,
    percent: percent == null ? null : Math.max(0, Math.min(100, percent)),
  };
  activity.last = null;
  emit();
}

export function finishTask(status, label, error = "") {
  const task = activity.current;
  const name = label || task?.label;
  activity.current = null;
  if (name) {
    activity.last = { ...task, label: name, status, error };
    activity.history.unshift({ time: new Date(), status, label: name });
    activity.history.length = Math.min(activity.history.length, MAX_HISTORY);
    log(status === "error" ? "ERROR" : "INFO", error || name);
  }
  emit();
}

// Ẩn thẻ kết quả của tác vụ vừa xong.
export function dismissLast() {
  if (!activity.last) return;
  activity.last = null;
  emit();
}
