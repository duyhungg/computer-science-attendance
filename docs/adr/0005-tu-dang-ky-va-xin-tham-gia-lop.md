# ADR 0005: Sinh viên tự đăng ký bằng Google và xin tham gia lớp

- Trạng thái: Chấp nhận (chủ dự án chọn ngày 2026-12-19: tài khoản tự tạo luôn là sinh viên, hỏi MSSV
  ở lần đầu, giảng viên bật nhận yêu cầu cho từng lớp)
- Ngày: 2026-12-19

## Bối cảnh

Trước đây đăng nhập Google chỉ mở được tài khoản **đã có sẵn** (admin tạo, hoặc tạo khi giảng viên nhập danh
sách lớp). Gmail chưa có trong hệ thống bị từ chối, và sinh viên chỉ vào lớp khi giảng viên tự thêm. Chủ dự
án muốn tài khoản nào đăng nhập cũng được và sinh viên tự tìm lớp để xin vào, giảng viên duyệt.

## Quyết định

**Tự đăng ký**

- Tài khoản Google không khớp ai (theo `google_sub`, email, hoặc email trường = MSSV) và có email đã được
  Google xác minh thì được tạo **tài khoản sinh viên**. Không bao giờ tự tạo giảng viên hay admin.
- Email trường thật (Workspace, có claim `hd`) dạng `MSSV@<GOOGLE_STUDENT_DOMAINS>`: tạo ngay, MSSV lấy từ
  email, họ tên lấy từ tài khoản Google.
- Gmail khác: `POST /auth/google` trả `signup` (không có token), web hỏi MSSV + họ tên rồi gọi
  `POST /auth/google/signup` với cùng ID token.
- MSSV đã có tài khoản thì **từ chối** (409): không giao tài khoản và dữ liệu điểm danh của người khác cho ai
  gõ đúng MSSV. Chủ thật đăng nhập bằng mật khẩu rồi liên kết Google như trước.
- Mật khẩu của tài khoản tự tạo là ngẫu nhiên; người dùng vào bằng Google. Ghi `audit_logs` `signup_google`.
- Tắt được bằng `GOOGLE_SELF_SIGNUP=false` (khi đó quay về hành vi cũ).

**Xin tham gia lớp**

- `classes.allow_join_requests` (mặc định tắt): giảng viên bật cho từng lớp. Chỉ lớp đang bật và chưa hết
  học kỳ mới hiện trong mục "Tham gia lớp" của sinh viên. Danh sách chỉ có tên lớp, mã học phần, học kỳ, tên
  giảng viên, không có danh sách sinh viên.
- Bảng `join_requests(class_id, student_id, status pending|approved|rejected, message, decided_by...)`, duy
  nhất theo (lớp, sinh viên); gửi lại sau khi bị từ chối thì mở lại chính yêu cầu đó.
- Chỉ giảng viên của lớp (hoặc admin) duyệt. Duyệt = thêm `enrollments`, ghi `audit_logs`. Trước khi duyệt,
  sinh viên **không** thuộc lớp nên không được so khớp khuôn mặt và không thấy gì của lớp (CLAUDE.md §5:
  chỉ so khớp sinh viên trong `enrollments`).
- Giảng viên thấy MSSV, họ tên và email của người xin vào để kiểm tra trước khi duyệt.

## Hệ quả

- Rủi ro còn lại: một người dùng Gmail cá nhân có thể đăng ký trước bằng MSSV của người khác **chưa** có
  tài khoản. Họ vẫn không vào được lớp nào nếu giảng viên không duyệt. Chủ thật sẽ bị báo "MSSV đã có tài
  khoản" và báo giảng viên/admin để xử lý. Nếu giảng viên sau đó nhập danh sách lớp có MSSV đó, hệ thống
  ghi danh vào tài khoản đã có, nên giảng viên cần kiểm tra email trong danh sách lớp. Việc sau có thể làm:
  đánh dấu MSSV "chưa xác minh" với tài khoản Gmail cá nhân.
- Yêu cầu tham gia không hết hạn; giảng viên duyệt hoặc từ chối, sinh viên có thể huỷ khi còn chờ.
