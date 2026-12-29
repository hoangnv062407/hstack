# Kiểm chứng và mở draft PR

> Bản tiếng Anh: [English](../../guide/03-verification.md)

Ghi trước một hành vi phân biệt bản lỗi với bản đúng. Với lỗi UI, ghi đường dẫn, viewport, thao tác chính xác, trạng thái quan sát được và yêu cầu mạng liên quan. Với CLI hoặc backend, chạy lệnh hay hành trình qua runtime thực và giữ đầu ra đủ để đối chiếu.

1. Chạy bản gốc và ghi lại triệu chứng. Với Benny, tái hiện trực tiếp trên storefront thật của shop (dùng `mock_network`, tài khoản tag `wizz-support`, hoặc draft theme `Live - Wizz Support`), trên `hoang2nd` local dev cho thay đổi Admin/backend, hoặc trên Shopify staging (`production-ykwcxpee`) khi kịch bản không phụ thuộc theme và shop khách thiếu điều kiện tái hiện (không fallback staging cho lỗi conflict theme).
2. Áp dụng bản sửa trong worktree riêng (do watcher tạo sẵn). Chạy các kiểm tra dự án liên quan, giữ file test ở local (không đưa file test vào Benny PR) và chạy `/no-comments` (Comment Sicko) trên diff mã nguồn cuối cùng trước khi xuất bản. Xác nhận preview đang phục vụ đúng revision.
3. Lặp lại hành trình với điều kiện tương đương. Kiểm tra những luồng kế cận bị ảnh hưởng, như kết quả thành công, lỗi nhập liệu hoặc giao diện mobile khi ticket đề cập.
4. Ghi kết quả trước và sau, revision, lệnh kiểm tra và giới hạn của bằng chứng. Lưu log, file thô, bằng chứng đã duyệt và file tạm trong `HSTACK_BENNY_RUN_DIR` (`logs/`, `raw/`, `evidence/`, `tmp/`). Khi báo cáo lỗi liên quan đến tích hợp downstream, quan sát chính tích hợp staging hoặc bộ ghi sự kiện thử nghiệm.

Có thể tạo skill `verify-<app>` bằng `hstack-create-verification-skill` để lưu cách chạy app, fixture và các hành trình chính. Với một thuộc tính cần chứng minh trong phạm vi mô hình, dùng `hstack-create-formal-verification-skill`.

Khi người dùng đã yêu cầu xuất bản, [playbook mở PR](../../../core/skills/hoang-mode/playbooks/opening-a-pr.md) yêu cầu draft, tiêu đề kỹ thuật và link ticket Help Scout trong body (hoặc rỗng nếu không có link ticket). Giữ bằng chứng support ở kênh riêng và xác nhận lại trạng thái draft sau khi mở. Chính sách cho ticket Help Scout nằm trong [quy tắc Benny](../../../automations/benny/policy.md).
