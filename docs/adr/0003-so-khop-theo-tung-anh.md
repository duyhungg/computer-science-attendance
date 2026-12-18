# ADR 0003: So khớp theo từng ảnh rồi gộp theo lượt

- Trạng thái: Đề xuất (đã có số liệu trên dữ liệu tổng hợp; cần xác nhận lại trên ảnh thật có đồng ý)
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

## Số liệu (2026-12-19, dữ liệu tổng hợp)

`python eval/synthetic.py` (DigiFace-1M, 40 sinh viên + 20 người lạ, 8 lượt × 2 ảnh chồng lấn),
`python eval/run.py --engine insightface`, model `insightface-buffalo_l`, ~0,5 s/ảnh trên CPU.

| Ngưỡng high / low | Recall theo lượt | Nhận nhầm | Người vắng bị đề xuất "cần xác nhận": cũ → mới |
| --- | --- | --- | --- |
| 0,55 / 0,40 (hiện tại) | 0,720 | 0 | 0 → 0 |
| 0,50 / 0,35 | 0,799 | 0 | 2 → 1 |
| 0,45 / 0,30 | 0,909 | 0 | 12 → 5 |
| 0,40 / 0,30 | 0,951 | 0 | 12 → 5 |

- Recall và tỉ lệ nhận nhầm của hai cách như nhau. Cách mới giảm số người **vắng** bị đưa vào
  danh sách cần xác nhận (12 → 5 ở `low=0,30`), đúng lỗi mà ADR này nhắm tới.
- Khuôn mặt tổng hợp khác biệt rõ hơn người thật và được dán lên nền trơn, nên tỉ lệ nhận nhầm 0
  ở đây **không** chứng minh được ngưỡng thấp là an toàn. Chỉ đổi ngưỡng sau khi đo trên ảnh lớp
  thật có đồng ý.
- Cùng lần đo phát hiện lỗi: với `INSIGHTFACE_DET_SIZE=1280`, khuôn mặt chiếm từ ~40% khung
  hình (selfie chụp gần) không được phát hiện. `InsightFaceEngine.analyze` giờ thử lại trên ảnh đã
  thêm viền khi không thấy mặt nào (`pad_to_shrink`). Trước khi sửa, 0/40 sinh viên tổng hợp đăng
  ký được; sau khi sửa, cả 40 đều đăng ký được.
