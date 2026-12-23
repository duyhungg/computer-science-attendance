# ADR 0009: Hướng dẫn chụp khuôn mặt, tự chụp khi đúng tư thế

- Trạng thái: Chấp nhận (đã thử với khuôn mặt tổng hợp trên Chrome; cần thử trên điện thoại thật)
- Ngày: 2026-12-23

## Bối cảnh

Sinh viên phải tự bấm chụp 5 ảnh selfie theo 5 tư thế. Nhiều ảnh bị chụp cùng một góc hoặc bị mờ, làm giảm chất
lượng nhận diện về sau. Cần một luồng tự nhận ra tư thế đúng rồi sang bước kế, không đếm ngược.

## Quyết định

- Dùng MediaPipe Face Landmarker (`@mediapipe/tasks-vision`, Apache 2.0) để đo góc quay đầu **ngay trong trình
  duyệt**. Thư viện này chỉ hướng dẫn chụp; nhận diện vẫn do `FaceEngine` ở máy chủ làm.
- **Ghim đúng bản 0.10.35.** Các bản 1.x đã kiểm tra (1.0.0–1.5.0) gửi số liệu sử dụng về Google và không có cách
  tắt. `apps/web/scripts/copy-face-guide.mjs` làm hỏng build nếu bản được cài có địa chỉ gửi số liệu.
- Thư viện và model (`apps/web/public/face-guide/`) phục vụ từ máy chủ của mình, không dùng CDN. Lần đầu tải
  khoảng 7 MB, chỉ khi sinh viên bấm chụp, sau đó trình duyệt giữ lại.
- Máy chủ không đổi: vẫn nhận 3–5 ảnh, vẫn kiểm tra như cũ. Không ai phải đăng ký lại.
- Luôn có lối khác: chụp tay từng ảnh, tải ảnh có sẵn, và nút "Chụp luôn" khi một bước quá 10 giây. Máy không
  chạy được thư viện thì tự chuyển sang chụp tay.

Quy tắc tư thế nằm ở hàm thuần `apps/web/src/lib/faceGuide.ts`, có test (`npm test`).

## Hệ quả

- Không phải chống giả mạo: giơ ảnh của người khác vẫn có thể qua được bước hướng dẫn.
- Không nhận bản vá mới của MediaPipe cho tới khi có bản không gửi số liệu.
