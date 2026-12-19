# ADR 0004: Lịch học hằng tuần và giờ bắt đầu buổi theo lịch

- Trạng thái: Chấp nhận (chủ dự án yêu cầu triển khai ngày 2026-12-19, theo các phương án được đề xuất)
- Ngày: 2026-12-19

## Bối cảnh

Lớp học có lịch cố định, ví dụ *Thị giác máy tính* thứ 3 từ 18:00 đến 20:30. Trước đây buổi học chỉ được
tạo khi giảng viên bấm "Mở buổi" và `sessions.started_at` là lúc bấm. Mốc ân hạn `late_after_minutes` vì
thế phụ thuộc giờ bấm, không phải giờ vào học. Hệ thống cũng không biết hôm nay có buổi nào và không phân
biệt được buổi nghỉ với buổi quên điểm danh.

## Quyết định

- Bảng `class_schedules`: một khung giờ hằng tuần của lớp (thứ, giờ bắt đầu, giờ kết thúc, phòng, áp dụng
  từ ngày đến ngày, mặc định đến hết học kỳ). Một lớp có nhiều khung; các khung của cùng lớp không được
  trùng giờ.
- Giờ trong lịch là **giờ đồng hồ địa phương** (`DISPLAY_TIMEZONE`, mặc định Asia/Ho_Chi_Minh), vì đó là quy
  tắc lặp lại. Đây là ngoại lệ có chủ đích của quy tắc "giờ lưu UTC": mọi *thời điểm* cụ thể (giờ bắt đầu
  buổi, giờ chụp) vẫn lưu UTC và được tính từ lịch trong hàm thuần `app/domain/schedule.py`.
- Bảng `schedule_exceptions`: một buổi theo lịch bị **nghỉ** hoặc **dời** (ngày, giờ, phòng khác). Buổi được
  nhận diện bằng ngày theo lịch gốc (`occurrence_date`) kể cả khi bị dời.
- Buổi theo lịch được mở từ `SCHEDULE_OPEN_EARLY_MINUTES` (mặc định 30) phút trước giờ học đến hết giờ.
  Khi mở, `sessions.started_at` = **giờ bắt đầu theo lịch**, không phải giờ bấm; `schedule_id` +
  `occurrence_date` là duy nhất nên mỗi buổi chỉ mở một lần. Ngoài khung giờ đó, giảng viên mở buổi đột xuất
  như trước (dạy bù, học thêm).
- Quy tắc tổng hợp trong `compute_session_attendance` **không đổi**: thấy ở lượt 1 vẫn là `present` bất kể
  lượt 1 chụp lúc nào; mốc ân hạn theo lịch chỉ ảnh hưởng các lượt sau.
- Không tạo trước buổi học từ lịch và không tự chốt buổi khi hết giờ: buổi chỉ có khi giảng viên mở, và chỉ
  giảng viên được chốt (CLAUDE.md §5). Đã điểm danh thì không nghỉ / dời / hoàn tác được buổi đó nữa.
- Xoá một khung lịch không xoá buổi đã học; buổi đó chỉ mất liên kết với lịch.

## Hệ quả

- Giảng viên thấy "Lịch dạy hôm nay" và bắt đầu buổi bằng một chạm; tab "Lịch học" trong trang lớp để nhập
  lịch, đánh dấu nghỉ và dời buổi.
- Đợt 2 (đã làm): sinh viên xem thời khoá biểu tuần của mọi lớp mình học (`GET /students/me/timetable`),
  gồm cả buổi đột xuất, kết quả điểm danh **của chính mình** từng buổi, buổi nghỉ / dời, và cảnh báo hai buổi
  trùng giờ. API chỉ đọc bản ghi điểm danh của sinh viên đang đăng nhập, không trả dữ liệu bạn cùng lớp.
- Việc sau: cảnh báo trùng lịch giữa các lớp của một giảng viên, nhập lịch theo tiết và đọc lịch từ file
  Excel của phòng đào tạo.
- Nếu muốn lượt 1 chụp sau mốc ân hạn cũng tính `late`, đó là thay đổi quy tắc §4 và cần ADR mới.
