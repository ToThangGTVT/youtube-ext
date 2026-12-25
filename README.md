<p><img src="icons/icon128.png" width="96" alt="TubeTick logo"></p>

# TubeTick

Extension Chrome/Edge (Manifest V3) giúp bạn kiểm soát thời gian xem YouTube:

- Hiện đồng hồ đếm tổng thời gian mở YouTube trong ngày, đặt cạnh logo. Sang ngày mới thì tự reset.
- Bấm vào đồng hồ để bật hoặc tắt Picture-in-Picture cho video đang phát.
- Nút lặp bên cạnh: bấm để lặp lại video, bấm lần nữa để tắt.
- Nút hình khung thoại trên trình phát: đọc to phụ đề từng câu theo thời gian của video, tự động dịch nếu cần.
- Nút hình danh sách trên trình phát: xem trước toàn bộ phụ đề kèm thời gian, bấm vào câu để tua tới đó.
- Bấm icon extension để chọn ngôn ngữ, giọng đọc, tốc độ và âm lượng.

Trên macOS nên tải giọng **Linh (Enhanced)** trong System Settings → Accessibility → Read & Speak → System voice → Manage Voices… để nghe tự nhiên hơn.

## Cài đặt

1. Mở `chrome://extensions` (Edge: `edge://extensions`).
2. Bật **Developer mode**.
3. Bấm **Load unpacked** và chọn thư mục này.
4. Reload lại tab YouTube.

## Chạy test

```
node --test test/lib.test.js
```

## Bản quyền

Copyright (C) 2026 ThangTQ

TubeTick là phần mềm tự do, phát hành theo [GNU General Public License v3.0](LICENSE). Ai phát hành lại TubeTick hoặc bản sửa đổi từ nó phải cung cấp mã nguồn, cũng theo GPLv3, và giữ nguyên ghi chú bản quyền. Phần mềm được cung cấp nguyên trạng, không kèm bảo hành.
