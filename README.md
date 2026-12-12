# Map Studio — Bản đồ Kiến trúc & Vệ tinh Siêu Nét

Ứng dụng web tĩnh (HTML/CSS/JS) hỗ trợ xuất bản đồ kiến trúc siêu nét bằng phương pháp chia lưới ghép khít (Tiled Grid Stitching) từ nguồn mở OpenFreeMap, ảnh vệ tinh Esri, địa hình DEM làm mịn và đồng bộ khung chụp trực tiếp với Google Earth Pro.

## Tính năng chính
- **3 chế độ hiển thị:** Bản đồ Nét (Vector), Vệ tinh (Esri), và Chồng lớp (Hybrid).
- **Co giãn độ dày nét theo Zoom:** Đường giao thông, nét bao khối nhà 2D, nét bờ nước, đường đồng mức tự thay đổi độ dày khi phóng to/thu nhỏ kèm thanh kéo tùy chỉnh trực tiếp.
- **Địa hình làm mịn (Smooth DEM):** Đổ bóng địa hình Igor Kiến trúc khử răng cưa ô vuông + tùy chọn Đường đồng mức.
- **Chụp chia lưới ghép khít (`1×1` → `6×6`):** Xuất ảnh PNG/JPG độ phân giải lớn (4K–8K+), tự ẩn chữ khi chụp.
- **Đồng bộ Google Earth Pro:** Nạp trực tiếp ảnh vệ tinh + KML từ Google Earth Pro làm khung chụp (hòa trộn `Multiply` trực tiếp trên bản đồ để căn chỉnh thông số Zoom/ΔX/ΔY trước khi xuất Bản đồ Nét khớp 100%).
