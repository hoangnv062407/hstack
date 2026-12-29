# Xử lý sự cố

> Bản tiếng Anh: [English](../../guide/06-troubleshooting.md)

| Triệu chứng | Cách kiểm tra |
| --- | --- |
| Skill không hiện | Chạy `node scripts/setup.mjs` để cài lại vào harness đang dùng, rồi kiểm tra cú pháp gọi theo [bảng cú pháp](01-cai-dat.md#3-cú-pháp-gọi-skill-theo-harness), tên thư mục đã cài và vị trí workspace. Mở phiên mới rồi tìm `hstack-help` trong danh sách skill. |
| Skill hiện nhưng link adapter lỗi | Đối chiếu gói đã cài với `dist/<harness>`. Chép cả cây tài liệu cùng skill, giữ cấu trúc thư mục. |
| Build báo `dist is out of date` | Chạy `node scripts/build-harnesses.mjs` rồi kiểm tra lại. Nếu `dist/` là thư mục do bạn tự tạo, di chuyển thư mục đó trước để dành tên `dist/` cho generator. |
| Đã sửa code `hstack` nhưng watcher/agent chưa nhận bản mới | Chạy `node scripts/build-harnesses.mjs` (không dùng `--build-only`) để đồng bộ sang các harness và xếp lịch `watch-helpscout.ps1 update`. Kiểm tra `watch-update.log`. |
| Model override không có hiệu lực | Kiểm tra đường dẫn model rule trong adapter và các giá trị model, effort mà phiên đang dùng hỗ trợ. |
| Chrome DevTools MCP không liệt kê trang hoặc kẹt hộp thoại `Allow remote debugging?` | Đảm bảo MCP server chạy qua wrapper `chrome-mcp-with-consent.mjs`, Chrome dùng giao diện **tiếng Anh**, và `MCP_TIMEOUT=60000` đã được đặt. Kiểm tra log trong `state/chrome-consent`. |
| Thiếu tool `mock_network` hoặc bị chặn đọc file khi override JS/CSS | Thêm `--category-network-mocks` và `--filesystem-root <workspace>` (ví dụ `D:/Code/Agapi`) vào cấu hình `args` của `chrome-devtools` MCP. |
| Staging preflight từ chối URL hoặc marker | So khớp origin HTTPS đầy đủ, kiểm tra redirect và đọc marker trên đúng tab. Nếu `staging` chuyển `/password`, kiểm tra `HSTACK_STAGING_ORIGIN` và `HSTACK_STAGING_PASSWORD`. |
| `preflight.mjs validate` báo `ENOENT` hoặc `must stay inside the workspace` | Đảm bảo chạy lệnh từ **thư mục gốc workspace** (ví dụ `D:\Code\Agapi`, không phải `D:\Code\Agapi\hstack`) và tệp `staging.featureMap` thực sự tồn tại trong repo app. |
| `annotate-evidence.py` lỗi thiếu thư viện hoặc không cắt được video | Cài Pillow (`pip install pillow`) và đảm bảo `ffmpeg` có trong `PATH`. Kiểm tra dung lượng file kết quả phải dưới 10 MB. |
| `fill-shopify-totp.mjs` không điền được mã 2FA | Kiểm tra `HSTACK_SHOPIFY_TOTP_SECRET` trong `.env` (hoặc `shopify-totp.secret` / `watch.env` dưới `%LOCALAPPDATA%\hstack-helpscout\`). |
| `benny-worktree.mjs` báo lỗi `symlinked node_modules` hoặc thiếu target | Gỡ `node_modules` đang trỏ junction/symlink rồi tạo worktree sạch. Với repo nhiều sub-project (`snap-b2b`, `wi2b`), truyền thêm `--target <tên-target>` khớp `worktree.targets` trong `benny-config`. |
| Draft đã tồn tại | Kiểm tra repository, base, head và trạng thái draft. Benny kiểm chứng bản sửa hiện có qua luồng riêng để tránh tạo PR trùng. |

**`benny-local-dev.mjs` / Cloudflare Quick Tunnel bị rate-limit:** Khi `shopify app dev` không tạo được Cloudflare Quick Tunnel (429 / rate limit), dùng cờ `--use-localhost` (dựa trên `localDev.localhostPort` trong `benny-config/<app>.json`) hoặc để `benny-local-dev.mjs start` tự fallback sang chế độ localhost khi kiểm chứng Embedded Admin. Sau khi xong, chạy `benny-local-dev.mjs stop <config>` để tắt server và khôi phục port tạm thời.

Khi báo một lỗi, ghi harness và phiên bản, entry point đang dùng, lệnh hoặc thao tác tái hiện, kết quả quan sát thực tế và lỗi đầu tiên. Lọc dữ liệu khách hàng, token và thông tin nội bộ trước khi chia sẻ.
