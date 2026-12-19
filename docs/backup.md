# Backup, khôi phục và đổi secret

Mọi lệnh chạy trên server, trong thư mục repo (`cd /opt/attendance`).

## 1. Đổi `JWT_SECRET` và `POSTGRES_PASSWORD`

Làm khi secret bị lộ (ảnh chụp màn hình, gửi nhầm), khi có người rời nhóm, hoặc định kỳ.

```bash
bash infra/rotate-secrets.sh          # đổi cả hai
bash infra/rotate-secrets.sh --jwt    # chỉ JWT_SECRET
bash infra/rotate-secrets.sh --db     # chỉ mật khẩu Postgres
```

- Script đổi mật khẩu **trong Postgres trước**, rồi mới ghi giá trị mới vào `.env`. Giá trị mới không bao giờ được in ra màn hình.
- Sau đó script khởi động lại `api` và `worker`, rồi chờ API sẵn sàng.
- `.env` cũ được giữ lại thành `.env.bak-<thời gian>` (quyền 600). Kiểm tra web chạy bình thường rồi xoá file đó.
- Đổi `JWT_SECRET` thì **mọi người phải đăng nhập lại**.

## 2. Backup hằng ngày

`infra/backup.sh` chạy theo cron lúc 2:15 mỗi đêm (do `first-deploy.sh` cài). Mỗi lần chạy, script:
- lưu `pg_dump` vào `backups/` và giữ 14 ngày;
- nếu có cấu hình, mã hoá bản dump rồi chép ra ngoài server.

Ảnh lớp không được backup. Ảnh chỉ là dữ liệu tạm (xoá sau học kỳ), còn kết quả điểm danh và embedding đều nằm trong database.

### Bật mã hoá và chép ra ngoài server (nên làm)

Bản dump chứa embedding khuôn mặt và dữ liệu cá nhân, nên chỉ được đưa ra ngoài server khi đã mã hoá.

1. **Tạo khoá mã hoá.** Lưu một bản ở nơi an toàn **ngoài server**, ví dụ trình quản lý mật khẩu. Mất khoá thì không khôi phục được bản backup.
   ```bash
   openssl rand -base64 48 > /root/attendance-backup.key && chmod 600 /root/attendance-backup.key
   cat /root/attendance-backup.key   # chép vào trình quản lý mật khẩu
   ```
2. **Cài rclone và tạo remote.** Ví dụ dùng Cloudflare R2 (miễn phí 10 GB) hoặc Google Drive:
   ```bash
   sudo apt install -y rclone
   rclone config    # n) New remote, đặt tên "r2" (loại s3 / Cloudflare) hoặc "gdrive" (loại drive)
   rclone mkdir r2:attendance-backups
   ```
3. **Thêm vào `.env`:**
   ```
   BACKUP_PASSPHRASE_FILE=/root/attendance-backup.key
   BACKUP_RCLONE_REMOTE=r2:attendance-backups
   BACKUP_KEEP_DAYS=14
   BACKUP_REMOTE_KEEP_DAYS=60
   ```
4. **Chạy thử:** `bash infra/backup.sh`. Script phải in ra hai dòng `backup ...` và `copied to ...`.

## 3. Diễn tập khôi phục (hằng tháng)

```bash
bash infra/restore.sh --check latest
```

- Lệnh này nạp bản backup mới nhất vào một database tạm, in số dòng của các bảng chính so với database đang chạy, rồi xoá database tạm. Database thật không bị đụng tới.
- Cron đã cài sẵn lệnh này lúc 4:00 ngày 1 mỗi tháng; kết quả ở `/var/log/attendance-restore-check.log`.
- Nếu lệnh báo lỗi (sai khoá, file hỏng), backup của bạn đang **không dùng được**: hãy sửa ngay.

## 4. Khôi phục thật

```bash
# Lấy bản từ ngoài server nếu cần
rclone copy r2:attendance-backups/attendance-2026-12-19-0215.sql.gz.enc backups/

bash infra/restore.sh backups/attendance-2026-12-19-0215.sql.gz.enc
```

- **Xác nhận:** script hỏi, bạn phải gõ `RESTORE` thì mới chạy.
- **Bản an toàn:** trước khi khôi phục, script backup database hiện tại thành `backups/before-restore-*.sql.gz`.
- **Thứ tự làm:** script nạp bản backup vào một database mới trước. Chỉ khi nạp thành công, nó mới dừng `api` và `worker`, tráo database rồi khởi động lại. Nếu sai khoá hay file hỏng, database đang chạy vẫn còn nguyên.
- **Mất dữ liệu sau thời điểm backup:** mọi thay đổi sau bản backup đó sẽ mất.
- **Khôi phục trên server mới:** chạy `bash infra/first-deploy.sh` trước, chép khoá và file backup vào, rồi chạy lệnh khôi phục ở trên.
