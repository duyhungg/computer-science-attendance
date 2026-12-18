# ADR 0003: So khớp theo từng ảnh rồi gộp theo lượt

- Trạng thái: Đề xuất (cần số liệu `eval/` trước khi merge)
- Ngày: 2026-12-19

## Bối cảnh

Trước đây mọi khuôn mặt của mọi ảnh trong một lượt được gán bằng **một** lần Hungarian.
Khi giảng viên chụp 2 ảnh, mỗi sinh viên xuất hiện 2 lần. Hungarian buộc mặt thứ hai sang
một sinh viên **khác**, thường là người vắng mặt. Nếu điểm vượt `THRESHOLD_LOW`, người đó
bị đề xuất "cần xác nhận", thậm chí "có mặt". Như vậy chụp thêm ảnh lại làm **tăng** tỉ lệ
nhận nhầm, trái với §5 ("ưu tiên bỏ sót hơn nhận nhầm").

## Quyết định

- Hungarian chạy **trong từng ảnh**: trong một ảnh, mỗi người chỉ xuất hiện một lần.
- Gộp các ảnh: với mỗi sinh viên chỉ khuôn mặt có điểm cao nhất được tính (`matched` hoặc `review`).
- Các khuôn mặt còn lại khớp cùng sinh viên đó:
  - điểm `>= THRESHOLD_HIGH` → `duplicate` (vẫn hiển thị là người đó, không tính thêm, embedding bị xóa khi xác nhận);
  - thấp hơn → `unknown` (giữ để đối chiếu lại khi có sinh viên đăng ký muộn).
- `match_faces(..., groups=photo_ids)`; không truyền `groups` thì hành vi như cũ (một ảnh).

## Hệ quả

- Vẫn đúng §5: mỗi sinh viên tối đa một khuôn mặt được tính mỗi lượt.
- Giá trị `decision` mới: `duplicate`. Frontend hiển thị như một khuôn mặt đã nhận ra.
- Theo §5, PR này phải chạy `python eval/run.py --engine insightface` và dán recall / tỉ lệ nhận nhầm / thời gian mỗi ảnh. `eval/run.py` hiện chấm từng ảnh riêng nên không đổi kết quả. Cần thêm manifest có nhiều ảnh cho cùng một lượt để đo cải thiện.
