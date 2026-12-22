# ADR 0007: Luật khoảng cách khi khớp khuôn mặt

- Trạng thái: Chấp nhận (số liệu trên dữ liệu tổng hợp; cần đo lại trên ảnh lớp thật có đồng ý)
- Ngày: 2026-12-22
- Bổ sung cho quy tắc hai ngưỡng ở CLAUDE.md §5

## Bối cảnh

Với `high=0,55`, `eval/run_month.py` chỉ tìm được 52,3% sinh viên có mặt mỗi lượt. Khuôn mặt hầu hết đều
được phát hiện, nhưng nhiều mặt đúng người chỉ đạt 0,40–0,55 nên rơi vào "cần xác nhận". Trong khi đó bạn
cùng lớp giống nhất thường chỉ đạt khoảng 0,31.

## Quyết định

Một khuôn mặt được tính là có mặt khi:

- điểm `>= MATCH_THRESHOLD_HIGH` (như cũ); **hoặc**
- điểm `>= MATCH_GAP_SCORE` (0,45) **và** hơn sinh viên giống thứ hai của lớp ít nhất `MATCH_MIN_GAP` (0,12).

Các trường hợp còn lại không đổi: từ `low` trở lên là "cần xác nhận", dưới `low` là mặt lạ.

- `MATCH_MIN_GAP=0` tắt luật, trở về đúng hành vi cũ.
- Lớp có dưới 10 sinh viên đăng ký khuôn mặt thì không dùng luật: ít người để so nên khoảng cách không nói
  lên điều gì.
- Hồ sơ khuôn mặt chỉ được bổ sung từ mặt giảng viên duyệt trong nhóm "cần xác nhận", không từ mặt được
  nhận tự động, để một kết quả sai không làm hỏng hồ sơ.
- AI vẫn chỉ đề xuất; giảng viên xác nhận từng lượt.

## Số liệu

`python eval/run_month.py` (60 sinh viên, 8 buổi, 32 ảnh, `insightface-buffalo_l`):

| | Trước | Sau |
| --- | --- | --- |
| Recall mỗi lượt | 52,3% (415/794) | 74,7% (593/794) |
| Nhận nhầm người | 0 | 0 |
| Mặt đúng người phải xác nhận tay | 237 | 59 |
| Sửa tay mỗi buổi nếu chỉ dùng AI | 34,8 | 21,0 |
| Sửa tay mỗi buổi sau khi đã duyệt "cần xác nhận" | 15,5 | 15,5 |

Thời gian mỗi ảnh không đổi: luật chỉ so sánh các điểm đã có.

## Phương án đã xét

- **Khoảng cách từ 0,40** thay vì 0,45: recall 78,5%, không nhầm khi cả lớp đã đăng ký. Nhưng ở các lớp ngẫu
  nhiên chỉ có 5–30 người đăng ký thì có nhận nhầm, nên bị loại. Phép thử này nay nằm trong `run_month.py`.
- **Chỉ hạ `high` xuống 0,45:** recall 76,3%, cũng 0 nhầm trên dữ liệu này. Không chọn vì không có gì bảo vệ
  khi hai người trong lớp giống nhau; luật khoảng cách để giảng viên quyết định trường hợp đó.
- **Ghép thêm embedding của ảnh lật gương:** chỉ thêm khoảng 1 điểm khi đã có luật khoảng cách, mà phải tính
  lại mọi embedding (`model_version` mới).

## Hệ quả

- Ngưỡng được chọn trên chính bộ dữ liệu tổng hợp dùng để đo, nên kết quả thực tế có thể khác. Cần đo lại
  trên ảnh lớp thật có đồng ý; nếu có nhận nhầm thì đặt `MATCH_MIN_GAP=0` ngay, không cần deploy code mới.
- Ảnh lớp được gửi nguyên bản từ trình duyệt: thu nhỏ về 2560 px trước khi gửi làm recall giảm từ 52,3%
  xuống 50,6%. Chỉ thu nhỏ khi ảnh vượt giới hạn 10 MB.
