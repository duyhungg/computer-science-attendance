# Quy tắc dự án Attendance (điểm danh bằng khuôn mặt)

File này là luật chung cho mọi người và mọi AI coding assistant (Claude, Codex, Copilot, Gemini...) làm việc trong repo. Kế hoạch chi tiết: xem doc "Kế hoạch & quy tắc dự án điểm danh bằng khuôn mặt".

## 1. Dự án làm gì

- Giảng viên chụp/tải ảnh lớp lên web, hệ thống nhận diện khuôn mặt và **đề xuất** danh sách có mặt; giảng viên xác nhận rồi chốt.
- Một **buổi học (session)** có thể có **nhiều lượt điểm danh (round)** để ghi nhận sinh viên đi trễ.
- Vai trò: `admin`, `lecturer`, `student`.
- Gmail chưa có tài khoản được tự tạo tài khoản **sinh viên** (hỏi MSSV, không lấy MSSV đã có chủ); sinh viên xin tham gia lớp đang mở nhận yêu cầu và chỉ vào lớp khi giảng viên duyệt (ADR 0005).

## 2. Cấu trúc repo

```
attendance/
  apps/web/          # Next.js + TypeScript (frontend); type API sinh từ OpenAPI ở src/generated/
  services/api/      # FastAPI (REST, auth, nghiệp vụ)
  services/ai/       # thư viện face_ai: interface FaceEngine, matching (worker chạy trong services/api)
  infra/             # docker-compose, Dockerfile, Caddy, cấu hình deploy
  eval/              # script + manifest tập kiểm thử (KHÔNG chứa ảnh)
  docs/              # ADR (docs/adr/), sơ đồ, hướng dẫn
```

Không tạo thư mục cấp cao mới khi chưa có ADR.

## 3. Tech stack (không tự ý đổi)

| Tầng | Công nghệ |
| --- | --- |
| Frontend | Next.js (App Router), TypeScript strict, Tailwind, shadcn/ui |
| Backend | Python 3.11+, FastAPI, SQLAlchemy 2, Alembic, Pydantic v2 |
| AI | InsightFace (SCRFD + ArcFace), ONNX Runtime, OpenCV, NumPy |
| Hàng đợi | Redis + RQ (hoặc Celery) |
| CSDL | PostgreSQL 16 + pgvector |
| Lưu ảnh | Volume Docker trên VPS (mặc định) hoặc S3 / Cloudflare R2, luôn private |
| Hạ tầng | Docker Compose, Caddy (HTTPS), GitHub Actions |

Thêm thư viện mới: ghi lý do trong mô tả PR. Đổi một dòng trong bảng trên: cần ADR.

## 4. Nghiệp vụ điểm danh nhiều lượt (BẮT BUỘC tuân thủ)

- `session` = một buổi học; `attendance_round` = một lượt điểm danh trong buổi (`round_no` 1, 2, 3...).
- Lịch học hằng tuần (`class_schedules`, nghỉ/dời ở `schedule_exceptions`) lưu theo giờ địa phương; buổi mở từ lịch có `started_at` = giờ bắt đầu theo lịch, mỗi buổi theo lịch mở một lần; không tự tạo hay tự chốt buổi từ lịch (ADR 0004).
- Ảnh (`session_photos`) luôn thuộc **một round**, không gắn thẳng vào session.
- `round_marks(round_id, student_id, seen, method)` lưu ai được nhìn thấy ở lượt nào.
- `attendance_records` là kết quả cuối của buổi, **luôn tính lại** từ `round_marks` + chỉnh sửa tay, không ghi đè trực tiếp từ AI:
  - thấy ở round 1 (hoặc trong `late_after_minutes` đầu) → `present`
  - lần đầu thấy ở round ≥ 2 → `late`, `check_in_at` = giờ của round đó
  - không thấy ở round nào → `absent` (giảng viên có thể đổi thành `excused`)
  - tùy chọn theo lớp: có ở round đầu nhưng không ở round cuối → `left_early`
- Chỉnh sửa tay của giảng viên (`overridden_by`) luôn thắng kết quả tính tự động và phải ghi `audit_logs`.
- Mỗi round so khớp với **toàn bộ** sinh viên của lớp (cần để phát hiện về sớm); giao diện đánh dấu "mới" cho người chưa được ghi nhận ở các round trước. Mọi detection đều được lưu.
- Sau khi `POST /sessions/{id}/close` thì không mở thêm round; sửa sau đó chỉ qua khiếu nại/admin (ngoại lệ: giảng viên được duyệt đề xuất bổ sung từ đăng ký muộn, xem ADR 0002).
- **Sinh viên đăng ký khuôn mặt muộn** (sau khi lượt đã chụp):
  - Detection không khớp ai = "mặt lạ": lưu bbox + embedding (không lưu ảnh cắt), có `expires_at` = 30 ngày sau khi học kỳ kết thúc, hết hạn thì xóa.
  - Khi sinh viên đăng ký xong, job `rematch_unknown_faces(student_id)` đối chiếu với mặt lạ của các lớp em đó học, chỉ trong các buổi còn hạn lưu (cả học kỳ).
  - Kết quả khớp chỉ tạo **đề xuất bổ sung** cho giảng viên duyệt, không tự đổi `attendance_records`.
  - Duyệt xong thì thêm `round_marks` cho đúng lượt chứa khuôn mặt đó rồi tính lại: lượt 1 → `present`, lượt ≥ 2 → `late`. Giờ đăng ký không ảnh hưởng trạng thái.
  - Không khớp mặt nào → giữ `absent`; chỉ sửa được qua khiếu nại hoặc giảng viên sửa tay.
  - Khi mở buổi, hiển thị cho giảng viên danh sách sinh viên chưa đăng ký khuôn mặt.
- Logic tổng hợp nằm ở **một** hàm thuần (ví dụ `compute_session_attendance()`) có unit test đủ các trường hợp trên.

## 5. Quy tắc AI / nhận diện

- AI chỉ **đề xuất**; không bao giờ tự đánh vắng hoặc chốt buổi khi giảng viên chưa xác nhận.
- Chỉ so khớp với sinh viên **thuộc lớp đó** (`enrollments`), không tìm trên toàn trường.
- Mỗi sinh viên khớp tối đa một khuôn mặt mỗi round (gán bằng Hungarian), gộp kết quả nhiều ảnh trong round.
- Hai ngưỡng: `>= THRESHOLD_HIGH` → có mặt; giữa hai ngưỡng → cần xác nhận, trừ khi đạt `MATCH_GAP_SCORE` và hơn sinh viên giống thứ hai của lớp ít nhất `MATCH_MIN_GAP` → có mặt (ADR 0007); `< THRESHOLD_LOW` → mặt lạ. Ngưỡng đọc từ config, chọn bằng tập kiểm thử, không hard-code.
- Ưu tiên bỏ sót hơn nhận nhầm người: tỉ lệ nhận nhầm là chỉ số quan trọng nhất.
- Mọi embedding lưu kèm `model_version`; không bao giờ so khớp embedding của hai model khác nhau. Đổi model = migration tính lại toàn bộ embedding.
- Mọi truy cập model đi qua interface `FaceEngine` (`detect`, `embed`, `quality`); code ngoài `services/ai` không import trực tiếp InsightFace/ONNX.
- PR chạm vào `services/ai` phải chạy `eval/` và dán số liệu (recall, nhận nhầm, thời gian/ảnh) vào mô tả PR. Không merge nếu tỉ lệ nhận nhầm tăng.
- Lưu ý giấy phép: trọng số pretrained của InsightFace chỉ dùng phi thương mại. Trước khi thương mại hóa phải đổi model hoặc mua license.

## 6. Bảo mật & dữ liệu sinh trắc học

Dữ liệu khuôn mặt là dữ liệu cá nhân nhạy cảm (Luật Bảo vệ dữ liệu cá nhân 91/2025/QH15, Nghị định 356/2025/NĐ-CP).

- Phải có bản ghi `consents` trước khi lưu embedding; rút đồng ý → xóa embedding, chuyển sang điểm danh tay.
- Chỉ lưu lâu dài **embedding**. Ảnh đăng ký xóa ngay sau khi tính embedding; ảnh lớp và mặt lạ giữ đến 30 ngày sau khi học kỳ kết thúc (cấu hình `RETENTION_DAYS_AFTER_SEMESTER`), job dọn dẹp chạy hằng ngày để xóa.
- **KHÔNG** commit ảnh thật, embedding, file `.env`, khóa, dump DB vào Git.
- **KHÔNG** ghi ảnh, embedding, email, mã sinh viên vào log ứng dụng.
- Bucket ảnh private; trả ảnh cho client bằng presigned URL hết hạn ≤ 5 phút.
- Phân quyền theo vai trò **và** theo lớp: giảng viên chỉ thấy lớp mình dạy, sinh viên chỉ thấy dữ liệu của mình. Mọi endpoint phải kiểm tra quyền ở tầng service, có test cho trường hợp bị từ chối.
- Upload: chỉ JPEG/PNG/HEIC, tối đa 10 MB/ảnh, kiểm tra magic bytes, không tin extension.
- Rate limit cho login và upload; đăng nhập chỉ bằng Google, không lưu mật khẩu (ADR 0006); JWT access ngắn hạn + refresh token.
- Mọi thay đổi điểm danh ghi `audit_logs` (ai, lúc nào, trước, sau).

## 7. Quy tắc code

**Chung**
- Cấu hình qua biến môi trường (có `.env.example`), không hard-code URL, ngưỡng, secret.
- Tên biến, hàm, bảng, commit bằng tiếng Anh; text hiển thị cho người dùng bằng tiếng Việt (qua file i18n).
- Giờ lưu UTC trong DB, hiển thị theo `Asia/Ho_Chi_Minh`.

**Python (services/api, services/ai)**
- Type hint bắt buộc; `ruff` (lint + format) và `mypy` phải sạch.
- Pydantic schema cho mọi request/response; không trả model ORM ra ngoài.
- Route handler (`app/api/`) mỏng: logic nghiệp vụ và truy cập DB ở `app/services/`, logic thuần không I/O ở `app/domain/`.
- Đổi schema DB chỉ qua migration Alembic; không sửa tay DB.
- Việc nặng (nhận diện, xuất báo cáo) chạy ở worker qua hàng đợi, không chạy trong request.

**TypeScript (apps/web)**
- `strict: true`; không dùng `any` nếu không có comment lý do.
- Gọi API qua `src/lib/api.ts`, dùng type sinh từ OpenAPI (`src/generated/api-types.ts`). Đổi API backend thì chạy `python -m app.export_openapi` rồi `npm run gen:api`.
- Giao diện ưu tiên điện thoại (giảng viên chụp ảnh trên điện thoại).

## 8. Kiểm thử

- Unit test cho service và hàm tổng hợp điểm danh; integration test API với Postgres thật trong Docker.
- Không mock DB trong integration test. Không skip test để CI xanh.
- Dữ liệu test dùng ảnh tổng hợp hoặc ảnh đã có đồng ý, để ngoài repo (tải qua script).

## 9. Git & quy trình

- `main` luôn deploy được; làm việc trên nhánh `feat/...`, `fix/...`, `chore/...`, merge qua Pull Request.
- Commit theo Conventional Commits: `feat:`, `fix:`, `refactor:`, `test:`, `docs:`, `chore:`.
- PR phải pass CI (lint, type check, test, build) và nên dưới ~400 dòng thay đổi.
- Quyết định kỹ thuật lớn ghi ADR trong `docs/adr/NNNN-tieu-de.md`.

## 10. Lệnh thường dùng

```bash
docker compose up -d                      # chạy toàn bộ hệ thống local
cd services/api && pytest                 # cần Postgres có pgvector, xem README
cd services/ai && pytest
ruff check services && ruff format --check services && (cd services/api && mypy app)
python eval/run.py --engine insightface   # đánh giá model trên tập kiểm thử
python eval/synthetic.py                  # dựng tập kiểm thử tổng hợp (DigiFace-1M) khi chưa có ảnh thật
python eval/class_month.py --out ../attendance-testdata/class60-month   # 1 lớp 60 SV, 1 tháng (tổng hợp)
python eval/run_month.py --data ../attendance-testdata/class60-month    # chạy cả pipeline, ghi results/report.md
cd apps/web && npm run lint && npm run typecheck && npm test && npm run build
```

(Cập nhật mục này khi lệnh thật thay đổi.)

## 11. Với AI coding assistant

- Đọc file này trước khi sửa code. Khi quy tắc mâu thuẫn với yêu cầu, hỏi lại thay vì tự quyết.
- Không tự thêm dependency, đổi tech stack, sửa migration đã merge, hay tắt kiểm tra quyền.
- Mỗi thay đổi kèm test; chạy lint/type check/test liên quan trước khi báo xong.
- Không đọc, in, hay gửi ra ngoài ảnh khuôn mặt, embedding hoặc dữ liệu sinh viên thật.
