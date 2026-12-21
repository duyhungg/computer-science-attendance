# ADR 0006: Chỉ đăng nhập bằng Google, bỏ mật khẩu

- Trạng thái: Chấp nhận (chủ dự án yêu cầu ngày 2026-12-21: bỏ giao diện và logic đăng nhập bằng tài khoản
  mật khẩu, chỉ đăng nhập bằng email; admin thêm giảng viên bằng email)
- Ngày: 2026-12-21
- Thay thế một phần: ADR 0005 (câu "chủ thật đăng nhập bằng mật khẩu rồi liên kết Google")

## Bối cảnh

Hệ thống có hai cách đăng nhập: email/MSSV + mật khẩu, và Google. Mật khẩu kéo theo nhiều việc:
- mật khẩu tạm in ra khi nhập danh sách lớp hoặc thêm sinh viên;
- bắt đổi mật khẩu ở lần đầu;
- admin đặt lại mật khẩu;
- liên kết Google thủ công cho Gmail cá nhân.

Nhà trường đã dùng Google Workspace (email trường có MSSV), và giảng viên đều có email Google.

## Quyết định

**Tài khoản là một email Google.** Không lưu mật khẩu.

- **Admin thêm tài khoản chỉ bằng email:** chọn vai trò, nhập họ tên và email; với sinh viên thì thêm MSSV.
  Người đó đăng nhập bằng nút Google với đúng email ấy.
- **Đăng nhập Google khớp tài khoản theo thứ tự:**
  1. `google_sub` đã lưu;
  2. email đã được Google xác minh;
  3. email trường `MSSV@<GOOGLE_STUDENT_DOMAINS>`.
  Lần đầu khớp thì tự lưu `google_sub` (ghi `audit_logs` `link_google`), nên không còn bước "liên kết Google".
- **Tài khoản sinh viên tạo từ file Excel hoặc khi thêm tay:**
  - không có mật khẩu để phát;
  - sinh viên đăng nhập bằng email trường;
  - nếu giảng viên nhập email (ví dụ Gmail) thì sinh viên dùng email đó.
- **Gmail chưa có trong hệ thống:** vẫn tự đăng ký làm sinh viên theo ADR 0005. MSSV đã có chủ vẫn bị từ
  chối; chủ thật đăng nhập bằng email trường.
- **Gỡ khỏi API:**
  - `POST /auth/login`, `POST /auth/change-password`, `POST /admin/users/{id}/reset-password`,
    `POST /auth/google/link`;
  - cờ "phải đổi mật khẩu".
- **Migration 0008** xóa cột `users.password_hash` và `users.must_change_password`.
  - Downgrade tạo lại cột với giá trị `!`, không khớp mật khẩu nào.
  - Hash cũ không khôi phục được.
- **Bỏ thư viện `argon2-cffi`.**
- **Khởi tạo admin:** `python -m app.cli create-admin EMAIL "Họ tên"`.
  - Tạo admin mới, hoặc nâng tài khoản giảng viên đã có lên admin.
  - Không nâng tài khoản sinh viên.
- **`APP_ENV=production` từ chối khởi động khi thiếu `GOOGLE_CLIENT_ID`:** không có Google thì không ai vào
  được.
- **Khoá tài khoản vẫn như cũ:** `is_active=false` chặn đăng nhập Google, và `token_version` thu hồi refresh
  token.

## Hệ quả

- Ít bí mật phải bảo vệ và phát tay hơn: không còn mật khẩu tạm, file CSV mật khẩu hay brute-force mật khẩu.
  Bảo mật đăng nhập dựa vào Google (2FA, chính sách Workspace của trường).
- **Phụ thuộc Google:**
  - Google lỗi, hoặc OAuth client bị xóa hay đổi sai, thì không ai đăng nhập được.
  - Cách khôi phục: sửa `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` trong `.env`, rồi chạy lại `create-admin`.
- **Admin phải là một tài khoản Google.** Trước khi deploy bản này, chạy `create-admin` với email Google của
  admin nếu email admin hiện tại không phải tài khoản Google.
- **Email đăng ký phải khớp email Google thật.** Giảng viên đã được thêm bằng một email không phải tài khoản
  Google thì admin phải tạo lại tài khoản với email đúng. Hiện chưa có chức năng sửa email.
- Môi trường dev cần một OAuth client có origin `http://localhost:3000`. Test tự cấp token qua
  `tests/conftest.py`; đăng nhập Google được test bằng Google giả lập.
