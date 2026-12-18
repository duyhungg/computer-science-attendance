# Đóng góp cho dự án Attendance

Quy tắc đầy đủ nằm trong `CLAUDE.md` (bản giống hệt: `AGENTS.md`). Tóm tắt quy trình:

1. Tạo nhánh từ `main`: `feat/<ten-ngan>`, `fix/<ten-ngan>` hoặc `chore/<ten-ngan>`.
2. Commit theo Conventional Commits, ví dụ `feat(api): them luot diem danh`.
3. Chạy local trước khi mở PR: lint, type check, test (xem mục "Lệnh thường dùng" trong `CLAUDE.md`).
4. Mở Pull Request, điền checklist bên dưới, chờ CI xanh và 1 review.

## Checklist PR

- [ ] Có test cho thay đổi
- [ ] Lint, type check, test pass local
- [ ] Không commit ảnh thật, embedding, `.env`, secret
- [ ] Có migration Alembic nếu đổi schema
- [ ] Nếu chạm `services/ai`: đã chạy `eval/`, dán số liệu recall / nhận nhầm / thời gian
- [ ] Nếu đổi quyền truy cập: có test cho trường hợp bị từ chối
- [ ] Nếu quyết định kiến trúc lớn: có ADR trong `docs/adr/`
