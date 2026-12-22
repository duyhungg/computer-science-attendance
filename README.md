# Attendance: điểm danh lớp học bằng khuôn mặt

Giảng viên chụp ảnh lớp, hệ thống nhận diện khuôn mặt và đề xuất danh sách có mặt; giảng viên xác nhận rồi chốt. Một buổi có nhiều lượt điểm danh để ghi nhận sinh viên đi trễ, và sinh viên đăng ký khuôn mặt muộn vẫn được đối chiếu lại với ảnh cũ.

Quy tắc dự án: [CLAUDE.md](CLAUDE.md). Quyết định kiến trúc: [docs/adr](docs/adr).

## Thành phần

| Thư mục | Nội dung |
| --- | --- |
| `services/api` | FastAPI: auth, lớp, buổi, lượt, nhận diện (worker RQ), báo cáo Excel |
| `services/ai` | Thư viện `face_ai`: `FaceEngine` (InsightFace hoặc Fake), matching Hungarian theo từng ảnh + 2 ngưỡng (ADR 0003) |
| `apps/web` | Next.js + shadcn/ui (Radix), biểu đồ recharts, hiệu ứng GSAP: trang giảng viên và sinh viên |
| `infra` | Caddy (HTTPS, reverse proxy) |
| `eval` | Script đánh giá model trên ảnh lớp thật có nhãn |

## Chạy bằng Docker (khuyến nghị)

```bash
cp .env.example .env          # sửa mọi secret; đặt GOOGLE_CLIENT_ID (đăng nhập chỉ bằng Google)
docker compose up -d --build
docker compose exec api python -m app.cli create-admin ban@gmail.com "Quản trị"   # email Google của bạn
# dữ liệu demo (lớp + sinh viên mẫu): docker compose exec api python -m app.seed_demo
```

Xoá sạch dữ liệu (lớp, sinh viên, giảng viên, buổi học, ảnh, khuôn mặt...), chỉ giữ tài khoản admin. Không hoàn tác được: sao lưu trước.

```bash
bash infra/backup.sh
docker compose exec api python -m app.cli reset-data         # chỉ in số lượng sẽ xoá
docker compose exec api python -m app.cli reset-data --yes   # xoá thật
```

Đăng nhập **chỉ bằng Google** (ADR 0006): admin thêm giảng viên bằng email Google của họ; sinh viên dùng email trường hoặc tự đăng ký bằng Gmail (ADR 0005).

Mở http://localhost. Lần đầu xử lý ảnh, worker tải model `buffalo_l` (~280 MB) vào volume `models`.
Tài liệu API (Swagger) có ở http://localhost:8000/docs khi chạy dev; bản Docker không mở ra ngoài.

Muốn thử giao diện mà không cần model: đặt `FACE_ENGINE=fake` trong `.env` (mỗi dải màu đặc trong ảnh được coi là một khuôn mặt).

## Chạy dev không cần Docker

Cần Python 3.11+, Node 22, PostgreSQL 16 có extension `pgvector`, Redis.

```bash
# Backend
python -m venv .venv && source .venv/bin/activate
pip install -e "services/ai[dev,insightface]" -e "services/api[dev]"
cd services/api
export DATABASE_URL=postgresql+psycopg://postgres:postgres@localhost:5432/attendance
export QUEUE_BACKEND=sync FACE_ENGINE=insightface STORAGE_BACKEND=local JWT_SECRET=$(openssl rand -hex 32)
alembic upgrade head && python -m app.seed_demo
uvicorn app.main:app --reload --port 8000

# Frontend (terminal khác)
cd apps/web && npm install && npm run dev     # http://localhost:3000, /api được proxy sang :8000
```

`QUEUE_BACKEND=sync` xử lý ảnh ngay trong request (tiện khi dev). Production dùng `rq` + `python -m app.worker.run`.

## Kiểm thử

```bash
createdb attendance_test && psql attendance_test -c "CREATE EXTENSION vector"
cd services/api && pytest      # 16 test, dùng FakeEngine + Postgres thật
cd services/ai && pytest       # 8 test matching
```

## Deploy lên web (1 VPS)

1. VPS 4 vCPU / 8 GB RAM, cài Docker. Trỏ tên miền về IP của VPS.
2. `git clone`, tạo `.env` với `APP_ENV=production`, `DOMAIN=diemdanh.ten-mien.vn`, `CORS_ORIGINS=https://diemdanh.ten-mien.vn` và secret mạnh (`APP_ENV=production` từ chối khởi động nếu `JWT_SECRET` yếu).
3. `docker compose up -d --build`. Caddy tự xin chứng chỉ HTTPS.
   Cả lớp đăng ký khuôn mặt cùng lúc: chạy nhiều worker bằng `WORKER_REPLICAS` và `ONNX_THREADS` trong `.env` (ví dụ 8 nhân: `WORKER_REPLICAS=3`, `ONNX_THREADS=2`; mỗi worker cần khoảng 0,5–1 GB RAM).
4. Đặt cron hằng ngày: `docker compose run --rm -T --no-deps api python -m app.worker.cleanup` (xóa ảnh, mặt lạ hết hạn và selfie của job đăng ký bị treo).
5. Backup Postgres hằng ngày, mã hoá và chép ra ngoài server; diễn tập khôi phục hằng tháng; đổi secret khi bị lộ: xem [docs/backup.md](docs/backup.md).

## Lưu ý

- Trọng số InsightFace `buffalo_l` chỉ dùng cho mục đích phi thương mại.
- Không có mật khẩu: tài khoản sinh viên tạo từ file Excel đăng nhập bằng Google với email trường `<mssv>@domain` (`GOOGLE_STUDENT_DOMAINS`).
- Rate limit đăng nhập tính theo IP thật của client (uvicorn tin `X-Forwarded-For` từ Caddy); chỉnh bằng `RATE_*` trong `.env`.
- Đăng nhập Google (bắt buộc; `APP_ENV=production` từ chối khởi động khi thiếu `GOOGLE_CLIENT_ID`): tạo OAuth client ID loại *Web application* trong Google Cloud Console, thêm *Authorized JavaScript origin* `https://<DOMAIN>`, rồi đặt `GOOGLE_CLIENT_ID` (và `GOOGLE_STUDENT_DOMAINS` nếu trường dùng Google Workspace với email `<mssv>@domain`). Muốn nút "Google" gọn của app thay cho nút của Google (vốn tự hiện tên, email của tài khoản đang đăng nhập trên trình duyệt): đặt thêm `GOOGLE_CLIENT_SECRET` và thêm *Authorized redirect URI* `https://<DOMAIN>/google-callback`. Tài khoản Google chưa có trong hệ thống được tự tạo tài khoản sinh viên sau khi nhập MSSV (ADR 0005); giảng viên khớp theo email, sinh viên theo MSSV trong email trường hoặc Google đã liên kết.
- Ngưỡng `MATCH_THRESHOLD_HIGH/LOW` và luật khoảng cách `MATCH_GAP_SCORE`, `MATCH_MIN_GAP` (0 = tắt, ADR 0007) phải chỉnh lại bằng `eval/run.py` trên ảnh lớp thật trước khi dùng chính thức.
