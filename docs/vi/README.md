# Tài liệu hstack

> Bản tiếng Anh: [English](../README.md)

hstack dùng chung các skill và playbook kỹ thuật trên Cursor, Claude Code, Codex CLI, Antigravity và Command Code. Benny bổ sung luồng xử lý ticket Help Scout cho ứng dụng Shopify (storefront thật của shop, CS Dashboard, local dev `hoang2nd`, và staging khi phù hợp).

| Bạn muốn | Tài liệu |
| --- | --- |
| Chuẩn bị môi trường, build và cài cho harness đang dùng | [01 · Cài đặt](guide/01-cai-dat.md) |
| Chọn playbook, viết yêu cầu dễ kiểm chứng và phát triển chức năng mới | [02 · Dùng hstack-mode](guide/02-dung-hstack-mode.md) |
| Hiểu adapter chọn lệnh, agent và worktree thế nào | [Adapter theo harness](harness/README.md) |
| Kiểm chứng bản sửa và chuẩn bị draft PR | [03 · Kiểm chứng và mở draft PR](guide/03-kiem-chung.md) |
| Cấu hình workspace, `benny-config` và script hỗ trợ Benny | [04 · Luồng Benny](guide/04-benny.md) |
| Thêm skill hoặc đổi adapter | [05 · Tùy chỉnh hstack](guide/05-tuy-chinh.md) |
| Xử lý lỗi cài đặt, MCP, preflight, worktree hoặc staging | [06 · Xử lý sự cố](guide/06-xu-ly-su-co.md) |
| Cấu hình `.env`, thông tin đăng nhập và vận hành watcher Help Scout | [07 · Tiếp nhận yêu cầu từ Help Scout](guide/07-tiep-nhan-helpscout.md) |
| Gọi Benny từ ticket, tra app ID và sao chép mẫu lệnh | [08 · Gọi Benny từ ticket Help Scout](guide/08-goi-benny-tu-ticket.md) |

## Lộ trình setup từ đầu

1. Cài điều kiện tiên quyết, chạy `npm run setup` (hoặc `node scripts/setup.mjs`) để build và cài vào harness đang dùng, rồi gắn Chrome DevTools MCP theo [01 · Cài đặt](guide/01-cai-dat.md).
2. Tạo cấu hình `benny-config/<app>.json` cho từng app và kiểm tra bằng `preflight.mjs validate` theo [04 · Luồng Benny](guide/04-benny.md).
3. Tạo `.env`, `app-routes.json`, `shop-test-accounts.json` và chạy watcher theo [07 · Tiếp nhận yêu cầu từ Help Scout](guide/07-tiep-nhan-helpscout.md).
4. Tra cú pháp kích hoạt và danh sách app ID trong [08 · Gọi Benny từ ticket Help Scout](guide/08-goi-benny-tu-ticket.md).

Cách tổ chức tài liệu dựa trên [pstack docs](https://github.com/cursor/plugins/tree/main/pstack/docs). Các lệnh, đường dẫn và quy tắc vận hành trong bộ này áp dụng cho hstack.
