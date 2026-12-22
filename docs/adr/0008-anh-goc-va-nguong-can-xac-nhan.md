# ADR 0008: Cắt mặt từ ảnh gốc và hạ ngưỡng "cần xác nhận"

- Trạng thái: Chấp nhận (số liệu trên dữ liệu tổng hợp; cần đo lại trên ảnh lớp thật có đồng ý)
- Ngày: 2026-12-22
- Bổ sung cho ADR 0007

## Bối cảnh

Sau ADR 0007, recall mỗi lượt là 74,7% với 0 nhận nhầm, nhưng giảng viên vẫn phải sửa tay 15,5 sinh viên mỗi
buổi. Hai nguyên nhân sửa được mà không phải đổi model:

- Worker thu ảnh về 2560 px rồi mới cắt mặt để nhận diện, nên mặt ở cuối lớp bị mờ đi.
- Nhiều mặt đúng người đạt 0,35–0,40, bị xếp là "mặt lạ" và không được đề xuất tên.

## Quyết định

- **Cắt mặt từ ảnh gốc.** Ảnh lớp chỉ bị thu nhỏ khi cạnh dài quá 6000 px (để giữ bộ nhớ worker). Bước phát hiện
  vẫn dùng đầu vào `INSIGHTFACE_DET_SIZE`, nên thời gian gần như không đổi.
- **`MATCH_THRESHOLD_LOW`: 0,40 → 0,35.** Chỉ thêm đề xuất "cần xác nhận"; ngưỡng tự nhận "có mặt" giữ nguyên.
- **`MATCH_SINGLE_MIN` = 0,40** cho hai chỗ chỉ so với *một* người, không có bạn cùng lớp để đối chiếu: đề xuất
  bổ sung khi đăng ký muộn, và kiểm tra các ảnh selfie có cùng một người. Hai chỗ này trước dùng `LOW`; hành vi
  không đổi.
- **Mặt lạ do giảng viên gán tên không được thêm vào hồ sơ khuôn mặt** (xem số liệu).
- Giao diện nhắc chụp thêm khi lượt mới có 1 ảnh.

## Số liệu

`python eval/run_month.py` (60 sinh viên, 8 buổi, 32 ảnh, `insightface-buffalo_l`):

| | Trước | Sau |
| --- | --- | --- |
| Recall mỗi lượt | 74,7% (593/794) | 75,3% (598/794) |
| Nhận nhầm người | 0 | 0 |
| Nhận nhầm khi chỉ 5–40 người trong lớp đăng ký | 0 | 0 |
| "Cần xác nhận": đúng / sai người | 59 / 1 | 94 / 4 |
| Sửa tay mỗi buổi sau khi đã duyệt "cần xác nhận" | 15,5 | 11,2 |

Thời gian phân tích ảnh khi chạy cùng điều kiện (3 luồng CPU): 1,43 giây/ảnh ở cả hai cách.

**Số ảnh trong lượt:** sinh viên xuất hiện trong 1 ảnh đạt điểm 0,45 ở 74% trường hợp (500/674), trong 2 ảnh là
92% (110/120). Đây là cách tăng nhận diện hiệu quả nhất, nên giao diện nhắc chụp từ 2 ảnh.

**Học dần từ mặt đã xác nhận,** mô phỏng cả tháng: chỉ thêm mặt "cần xác nhận" mà giảng viên duyệt thì 0 nhận nhầm;
thêm cả mặt lạ được gán tên thì có 4 lần nhận nhầm mà recall chỉ tăng khoảng 1 điểm. Nhãn trong phép thử này lấy từ
model `antelopev2`, nên con số chỉ có ý nghĩa tương đối.

## Phương án đã xét

- **`LOW` = 0,30:** sửa tay còn 9,6 mỗi buổi (đo khi chưa cắt từ ảnh gốc), nhưng đề xuất sai tăng lên 17.
- **`INSIGHTFACE_DET_SIZE=1920`:** recall 76,1% nhưng ít đề xuất hơn (sửa tay 15,5) và chậm hơn 13%.
- **Model `antelopev2` (ArcFace R100):** recall 78,5%, sửa tay 12,1 (cùng ngưỡng cũ), chậm hơn 29%. Có 1 lần nhận
  nhầm khi chỉ một phần lớp đăng ký, và mọi sinh viên phải đăng ký lại vì ảnh selfie không được lưu.

## Hệ quả

- Server đã có `MATCH_THRESHOLD_LOW=0.40` trong `.env` phải tự đổi thành `0.35`; giá trị trong `.env` thắng mặc định.
- Kích thước mặt để tính chất lượng nay đo trên ảnh gốc, nên ít mặt bị loại vì "ảnh kém" hơn (7 → 3).
