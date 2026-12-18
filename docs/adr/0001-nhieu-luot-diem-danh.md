# ADR 0001: Một buổi học có nhiều lượt điểm danh

- Trạng thái: Chấp nhận
- Ngày: 2026-12-18

## Bối cảnh

Sinh viên có thể đi học trễ. Một lần chụp ảnh đầu giờ không ghi nhận được họ, và giảng viên cần phân biệt "có mặt" với "đi trễ".

## Quyết định

- Tách `attendance_rounds` khỏi `sessions`: một buổi có nhiều lượt, ảnh thuộc từng lượt.
- Lưu `round_marks` (ai được thấy ở lượt nào) và tính `attendance_records` từ đó bằng một hàm thuần.
- Lần đầu thấy ở lượt 1 → `present`; lần đầu thấy ở lượt ≥ 2 → `late`; không thấy → `absent`.
- Chỉnh sửa tay của giảng viên luôn thắng và được ghi audit log.

## Hệ quả

- API có thêm tài nguyên `rounds` (`POST /sessions/{id}/rounds`, `POST /rounds/{id}/photos`...).
- Lượt sau chỉ cần so khớp sinh viên chưa được ghi nhận, giảng viên xác nhận ít hơn.
- Báo cáo chuyên cần có thêm cột "đi trễ" và giờ vào lớp.
