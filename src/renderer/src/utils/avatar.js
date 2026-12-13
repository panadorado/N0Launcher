// Vẽ avatar (mặt + lớp mũ overlay, nhìn thẳng) từ chính texture skin hiện
// tại của tài khoản — thay cho gọi ảnh ngoài (mineskin.eu) vốn không phải
// lúc nào cũng cập nhật ngay sau khi đổi skin, và không nhận diện được tài
// khoản Ely.by/Offline.
//
// Chạy hoàn toàn trong renderer bằng <canvas> — KHÔNG dùng sharp (native
// module, không thể bundle/chạy trong renderer vì launcher chạy với
// nodeIntegration: false / contextIsolation: true, xem webPreferences ở
// main/index.js và core/auth.js), tránh luôn rủi ro đóng gói binary native
// theo từng nền tảng/kiến trúc CPU khi build bằng electron-builder.
//
// Trả về Promise<string> (data URL PNG) — reject nếu thiếu skinUrl hoặc ảnh
// lỗi, để nơi gọi tự quyết định fallback (vd giữ nguyên avatar mineskin.eu
// đang hiển thị sẵn thay vì phá vỡ giao diện).
export function getSkinAvatarDataUrl(skinUrl, size = 128) {
  return new Promise((resolve, reject) => {
    if (!skinUrl) {
      reject(new Error("Không có skinUrl để tạo avatar."));
      return;
    }

    const img = new Image();
    img.crossOrigin = "anonymous";

    img.onload = () => {
      try {
        const canvas = document.createElement("canvas");
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext("2d");
        ctx.imageSmoothingEnabled = false;

        // Đầu (8,8,8,8) + lớp mũ overlay (40,8,8,8) — vùng này giống nhau ở
        // cả skin cũ (64x32) lẫn mới (64x64) nên không cần rẽ nhánh định
        // dạng như khi vẽ toàn thân (xem drawSkinFront trong app.js).
        ctx.drawImage(img, 8, 8, 8, 8, 0, 0, size, size);
        ctx.drawImage(img, 40, 8, 8, 8, 0, 0, size, size);

        resolve(canvas.toDataURL("image/png"));
      } catch (e) {
        reject(e);
      }
    };
    img.onerror = () =>
      reject(new Error(`Không tải được ảnh skin: ${skinUrl}`));
    img.src = skinUrl;
  });
}

// Trả về URL avatar mineskin.eu dùng làm ảnh mặc định/fallback đồng bộ ở MỌI
// nơi hiển thị avatar tài khoản (nút Auth ở sidebar, dropdown chuyển tài
// khoản, trang Account...) — luôn hiển thị NGAY trước khi (nếu có thể) được
// nâng cấp lên avatar vẽ từ chính texture skin thật qua getSkinAvatarDataUrl().
//
// - Tài khoản Offline không gắn với máy chủ tài khoản nào nên tên không phải
//   username Mojang thật -> tra theo tên trên mineskin.eu là vô nghĩa, luôn
//   dùng skin mặc định Steve.
// - Nếu đã biết chắc tài khoản không có skin thật (đã gọi skin:get và
//   `skinData.skinUrl` rỗng — vd Ely.by chưa từng upload skin) thì cũng dùng
//   Steve thay vì để mineskin.eu tự đoán/trả lỗi theo tên.
// - Các trường hợp còn lại (MSA, hoặc chưa biết skin vì chưa gọi skin:get —
//   vd các tài khoản khác trong danh sách chuyển nhanh) dùng mineskin.eu tra
//   theo tên tài khoản, giống hành vi cũ.
export function getAccountAvatarFallbackUrl(account, skinData, size = 64) {
  // Chỉ tài khoản Microsoft mới có username thật trên Mojang. Offline được lưu
  // với type "mojang" (xem loginOffline), còn tên Ely.by thuộc máy chủ khác —
  // tra mineskin.eu theo tên sẽ ra skin của một người chơi lạ trùng tên.
  const isMicrosoft = account?.meta?.type === "msa";
  const skinFetched = typeof skinData !== "undefined" && skinData !== null;
  const knownEmptySkin = skinFetched && !skinData.skinUrl;
  const name = account?.name;

  const useSteve = !isMicrosoft || knownEmptySkin || !name;
  const target = useSteve ? "steve" : encodeURIComponent(name);
  return `https://mineskin.eu/avatar/${target}/${size}`;
}

export default getSkinAvatarDataUrl;
