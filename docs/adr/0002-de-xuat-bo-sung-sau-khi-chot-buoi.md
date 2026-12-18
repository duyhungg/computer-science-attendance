# ADR 0002: Duyệt đề xuất bổ sung (đăng ký muộn) cho buổi đã chốt

- Trạng thái: Đề xuất (chờ chủ dự án duyệt)
- Ngày: 2026-12-19

## Bối cảnh

CLAUDE.md §4 có hai quy tắc chạm nhau:

1. "Sau khi `POST /sessions/{id}/close` thì không mở thêm round; sửa sau đó chỉ qua khiếu nại/admin."
2. "Sinh viên đăng ký khuôn mặt muộn: `rematch_unknown_faces` đối chiếu mặt lạ trong các buổi còn hạn lưu (cả học kỳ)... Duyệt xong thì thêm `round_marks` cho đúng lượt... rồi tính lại."

Gần như mọi buổi được đối chiếu lại đều đã chốt, vì giảng viên chốt buổi ngay cuối giờ.
Nếu áp quy tắc 1 cứng, quy tắc 2 sẽ không bao giờ có tác dụng.

## Quyết định

- Giảng viên của lớp **được** duyệt đề xuất bổ sung cho buổi đã chốt. Đây là ngoại lệ hẹp của quy tắc 1.
- Ngoại lệ chỉ áp dụng cho `match_suggestions`, tức khuôn mặt **đã có trong ảnh của lượt đó**. Nó không mở lại lượt, không thêm ảnh, không cho sửa tay.
- Mỗi lần duyệt ghi `audit_logs` gồm trạng thái trước và sau của sinh viên.
- Khi tính lại, buổi đã chốt giữ nguyên danh sách sinh viên tại thời điểm chốt. Sinh viên ghi danh sau đó không có bản ghi cho buổi này.
- Đề xuất không tạo cho lượt mà sinh viên đã được ghi nhận, và không tạo khi sinh viên không còn đồng ý.

## Hệ quả

- Cần sửa câu ở CLAUDE.md §4 thành: "sửa sau đó chỉ qua khiếu nại/admin, **trừ** duyệt đề xuất bổ sung từ đăng ký muộn (ADR 0002)".
- Nếu không chấp nhận: thêm kiểm tra `sess.status == closed` trong `session_service.decide_suggestion`, chỉ cho admin duyệt.
