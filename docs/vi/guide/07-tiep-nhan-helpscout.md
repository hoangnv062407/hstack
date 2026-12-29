# Tiếp nhận yêu cầu từ Help Scout

> Bản tiếng Anh: [English](../../guide/07-helpscout-intake.md)

Xem [tài liệu gọi Benny từ ticket](08-goi-benny-tu-ticket.md) để tra cú pháp, app ID, hàng đợi, ping và các mẫu yêu cầu.

## Gọi Benny từ ticket

Trong Help Scout, mở ticket thuộc hộp thư đã cấu hình và chọn **Note**. Tài khoản viết note phải có User ID trong `HSTACK_HELPSCOUT_OPERATOR_IDS`. Bắt đầu note bằng `[hstack] [app-id]`, rồi mô tả việc cần làm. Ví dụ:

```text
[hstack] [cart-drawer] Kiểm tra lỗi thêm sản phẩm vào giỏ, sửa và xác minh. Chỉ dùng Internal Note.
```

Watcher dùng app ID trong cặp ngoặc vuông thứ hai để xếp lịch. Các lượt cùng project hoặc cùng ticket chạy lần lượt. Các lượt ở project khác có thể chạy song song. Nếu chỉ ghi `[hstack]` hoặc app ID chưa có trong bảng định tuyến, lượt đó chạy riêng để Benny phân loại. Tag trên ticket Help Scout hiện chưa tự chọn project cho watcher.

Benny mặc định lưu kết quả rồi thử gửi một @mention Help Scout cho người viết note khi lượt đạt **Đã hoàn thành**. Thêm `[silent]` để tắt ping cho lượt đó.

Để xác minh lại một PR đã merge hoặc lỗi đã sửa (không sửa code hay tạo PR mới), dùng `[verify]` (ví dụ `[verify] [cart-drawer] Kiểm tra lại sau khi merge PR #33` hoặc `[verify] [silent] ...`). Lượt `[verify]` chạy ngay lập tức, không phải chờ hàng đợi và không chặn các lượt `[hstack]` khác.

Tra [bảng app ID, tag Help Scout và tệp config Benny](08-goi-benny-tu-ticket.md#app-id) để chọn cú pháp cho từng app. Tài liệu đó cũng có ví dụ cho hai lệnh tra cứu `[status]` và `[usage]`.

### Đọc trạng thái

- **Đã tiếp nhận yêu cầu** nghĩa là watcher đã tạo ghi chú theo dõi.
- **Đang xếp hàng** cho biết vị trí và ticket đang chạy mà yêu cầu phải chờ. Số 1 là lượt kế tiếp trong nhóm đang chờ. Watcher cập nhật vị trí khi hàng đợi tiến lên.
- **Đang xử lý** nghĩa là Benny đã bắt đầu. Kết quả cuối là **Đã hoàn thành**, **Bị chặn** hoặc **Gặp lỗi**.

## Chuẩn bị tệp môi trường (`.env`)

Chép `.env.example` ở thư mục gốc repo `hstack` thành `.env` (đã nằm trong `.gitignore`), hoặc tạo tệp `%LOCALAPPDATA%\hstack-helpscout\watch.env`.

Thứ tự chọn tệp môi trường của `watch-helpscout.ps1`:

1. Tham số `-EnvFile` nếu được truyền tường minh.
2. Tệp `.env` ở gốc repo `hstack` (khuyên dùng).
3. Tệp `%LOCALAPPDATA%\hstack-helpscout\watch.env` (nếu có thêm `%LOCALAPPDATA%\hstack-helpscout\cs-dashboard.env` thì tự nạp kèm).

Với chạy thủ công trên terminal, truyền các tệp môi trường cho Node.js bằng tùy chọn `--env-file` theo đúng thứ tự trên.

### Biến môi trường Help Scout

| Biến | Giá trị |
| --- | --- |
| `HELPSCOUT_APP_ID`, `HELPSCOUT_APP_SECRET` | Thông tin xác thực OAuth (`client_credentials`) của Help Scout Inbox API. Có thể thay bằng `HELPSCOUT_ACCESS_TOKEN` nếu dùng token tĩnh. |
| `HSTACK_HELPSCOUT_MAILBOX_ID` | ID dạng số của hộp thư Help Scout (ví dụ `331595`). |
| `HSTACK_HELPSCOUT_OPERATOR_IDS` | Danh sách User ID nhân viên được phép gửi yêu cầu, phân cách bằng dấu phẩy. |
| `HSTACK_HELPSCOUT_SINCE` | Mốc bắt đầu quét theo ISO 8601 có múi giờ (script Windows tự tạo `since.txt` nếu chưa đặt). |
| `HSTACK_HELPSCOUT_STATE_DIR` | Thư mục riêng để lưu biên nhận, hàng đợi và nhật ký sự kiện ngoài Git (mặc định `%LOCALAPPDATA%\hstack-helpscout\state` khi chạy `watch-helpscout.ps1`). |

### Biến môi trường Runner & Đường dẫn

| Biến | Giá trị |
| --- | --- |
| `HSTACK_BENNY_RUNNER` | Đường dẫn tuyệt đối đến chương trình runner (ví dụ `C:/Users/<user>/.local/bin/claude.exe` hoặc `C:/Users/<user>/AppData/Roaming/npm/cmdc.cmd`). |
| `HSTACK_BENNY_RUNNER_ARGS` | Mảng JSON các đối số đứng trước prompt (ví dụ `["--print"]` cho Claude Code, `["-p", "--yolo", "--trust"]` cho Command Code hoặc `["exec"]` cho Codex). |
| `HSTACK_BENNY_WORKSPACE` | Đường dẫn tuyệt đối đến workspace chứa các repo và `benny-config/` (ví dụ `D:/Code/Agapi`). |
| `HSTACK_BENNY_APP_ROUTES` | Đường dẫn tuyệt đối đến tệp JSON ánh xạ `app-id` sang đường dẫn tuyệt đối của tệp config Benny tương ứng. |
| `HSTACK_BENNY_CONFIGURATION` | Đường dẫn tuyệt đối đến config Benny nếu watcher chỉ phục vụ một app và không đặt `HSTACK_BENNY_APP_ROUTES`. |
| `HSTACK_BENNY_RUNS_DIR` | Thư mục lưu `logs/`, `raw/`, `evidence/`, `tmp/` của từng run (ví dụ `D:/Code/hstack-helpscout/runs`). |
| `HSTACK_BENNY_EFFORT` | Mức suy luận cho lượt `[hstack]` (`low`, `medium`, `high`). |
| `HSTACK_BENNY_VERIFY_EFFORT` | Mức suy luận riêng cho lượt `[verify]` (ví dụ `low`). |
| `HSTACK_BENNY_WORKER_EFFORT` | Mức suy luận cho `benny-repair-worker.mjs` (`low`, `medium`, `high`). |
| `HSTACK_BENNY_SPAWN_STAGGER_MS` | Thời gian giãn cách giữa các lần mở runner đồng thời (mặc định `5000` ms). |
| `MCP_TIMEOUT` | Thời gian chờ tối đa cho lệnh MCP (khuyên đặt `60000`). |
| `HSTACK_CLAUDE_TRANSCRIPTS` | Tùy chọn nếu thư mục phiên Claude khác mặc định `~/.claude/projects/D--Agapi`. Watcher đọc thư mục này để trả lời `[usage]`. |

### Biến môi trường Shopify Staging, Shop Test & 2FA

| Biến | Giá trị |
| --- | --- |
| `HSTACK_STAGING_ORIGIN` | Origin HTTPS của shop staging (ví dụ `https://production-ykwcxpee.myshopify.com`). |
| `HSTACK_STAGING_PASSWORD` | Mật khẩu storefront của shop staging để `sign-in-cs-dashboard.mjs staging` tự mở khóa khi gặp `/password`. |
| `HSTACK_SHOP_TEST_EMAIL` | Email test dự phòng khi chưa có tệp `shop-test-accounts.json`. |
| `HSTACK_SHOPIFY_TOTP_SECRET` | Chuỗi Base32 hoặc URI `otpauth://totp/...` để `fill-shopify-totp.mjs` tự điền mã 2FA Shopify Admin. Helper ưu tiên đọc từ biến môi trường, rồi lần lượt đến `shopify-totp.secret`, `cs-dashboard.env` và `watch.env` trong `%LOCALAPPDATA%\hstack-helpscout\`. |

### Biến môi trường CS Dashboard

Runner tự xác định thông tin đăng nhập dashboard theo tên app qua bộ biến:

- `CS_DASHBOARD_<APP>_URL`
- `CS_DASHBOARD_<APP>_USERNAME`
- `CS_DASHBOARD_<APP>_PASSWORD`

Với `<APP>` khớp các app đã cấu hình trong `.env.example`: `BOGO_PLUS`, `ADD_TO_CART`, `SNAP_CART_DRAWER`, `SNAP_B2B`, `SNAP_COD`, `SNAP_COUPON`, `SNAP_PRICE`, `WIZZ_NOTIFICATION_X`. Lưu ý giữ mật khẩu trong `.env` hoặc tệp môi trường riêng và không để lộ vào log hoặc ảnh chụp.

## Các tệp cấu hình riêng trong `%LOCALAPPDATA%\hstack-helpscout\`

Ngoài `.env`, chuẩn bị các tệp JSON sau (ngoài Git):

1. **Bảng định tuyến `app-routes.json`** (trỏ bởi `HSTACK_BENNY_APP_ROUTES`): ánh xạ từng `app-id` (chữ thường, số, dấu gạch nối) sang đường dẫn tuyệt đối của tệp config Benny tương ứng:

```json
{
  "bogo-plus": "D:/Code/Agapi/benny-config/bogo-plus.json",
  "snap-b2b": "D:/Code/Agapi/benny-config/snap-b2b.json"
}
```

2. **Danh sách tài khoản Shop test `shop-test-accounts.json`**: mảng JSON các email tài khoản test được phép dùng khi thử nghiệm trên storefront:

```json
[
  "qa-test-1@example.com",
  "qa-test-2@example.com"
]
```

Benny ưu tiên phiên Chrome đã đăng nhập đúng một tài khoản trong danh sách và kiểm tra danh tính trước khi thao tác. Nếu cần mã qua Gmail, Benny chỉ dùng hộp thư khớp với tài khoản đang xác minh.

## Quy trình hoạt động và các lệnh helper

Trong mã nguồn `hstack`, script nằm tại `automations/benny/scripts/helpscout-intake.mjs`. Trong gói đã cài đặt, script nằm tại `benny/scripts/helpscout-intake.mjs` dưới thư mục tài liệu của harness.

Các lệnh chính dùng trong một lượt chạy hoặc khi debug:

- `intake` / `watch`: quét hộp thư, tạo ghi chú tiếp nhận và phát việc cho runner.
- `bootstrap KEY [APP_ID...]`: nạp ticket đã tiếp nhận, đếm số attachment, định tuyến app (`route`), đọc file config và chạy `preflight` trong một lần gọi.
- `resume KEY`: nạp lại raw ticket và tiến độ từ biên nhận đã lưu.
- `attachments KEY [OUTDIR] [--ids ID1,ID2] [--include-own]`: tải tệp đính kèm từ conversation (mặc định vào `HSTACK_BENNY_RAW_DIR/attachments`).
- `stage KEY PHASE "DETAIL"`: ghi mốc vào `<KEY>.stages.jsonl`, `<KEY>.events.jsonl` và cập nhật ghi chú tiến độ trên Help Scout.
- `update KEY` (JSON trên stdin): cập nhật báo cáo tiến độ hoặc kết quả cuối (`running`, `blocked`, `failed`, `done`).
- `verify-note KEY`: đọc lại ghi chú sở hữu trên Help Scout để xác nhận trạng thái, section, attachment và `@mention`.
- `attach KEY <đường-dẫn-tuyệt-đối>` và `mention KEY`: đính kèm bằng chứng và gửi `@mention` hoàn thành cho lượt chạy thủ công (khi chạy qua watcher, watcher tự upload các file trong `HSTACK_BENNY_EVIDENCE_DIR` dưới 10 MB và gửi `@mention` sau khi runner thoát).
- `route [APP_ID...]`: kiểm tra nhanh bảng định tuyến cho một hoặc nhiều app ID.

Mỗi lượt tiếp nhận xử lý một ghi chú và lưu biên nhận theo `<conversationId>-<noteId>`. Khi cần xóa ghi chú do agent tạo, yêu cầu agent điều phối thao tác trên giao diện Help Scout qua Chrome DevTools MCP để đối chiếu đúng ID ghi chú trước khi xóa.

Watcher lưu đầu ra và mã thoát của runner trong `runner-logs/<KEY>.log` (hoặc `<runDir>/runner.log`). Sau khi runner thoát, nếu ghi chú vẫn ở trạng thái tiếp nhận hoặc đang xử lý, watcher tự ghi trạng thái gặp lỗi vào chính ghi chú đó.

Nếu hệ thống đã lưu biên nhận tiếp nhận nhưng chưa ghi được ID ghi chú phản hồi, kiểm tra cuộc hội thoại trên Help Scout trước khi thử lại vì lệnh `POST` có thể đã tạo ghi chú thành công.

## Chạy chương trình theo dõi trong terminal

Sau khi nạp `.env`, chạy lệnh sau từ thư mục gốc của `hstack`:

```powershell
node --env-file=.env automations/benny/scripts/helpscout-intake.mjs watch
```

Watcher quét mỗi 20 giây khi API đáp ứng kịp. Vòng đầu dùng mốc `HSTACK_HELPSCOUT_SINCE`. Các vòng sau chỉ lấy ticket thay đổi kể từ mốc quét đã lưu, lùi thêm 2 phút để không sót thay đổi sát ranh giới. Khi Help Scout trả `429`, watcher đợi 60 giây rồi thử lại. Nhấn **Ctrl+C** để ngừng nhận yêu cầu mới và chờ các lượt đang chạy hoàn tất.

## Chạy nền trên Windows

```powershell
.\automations\benny\scripts\watch-helpscout.ps1 start
.\automations\benny\scripts\watch-helpscout.ps1 status
.\dist\claude-code\hstack\benny\scripts\watch-helpscout.ps1 update
.\automations\benny\scripts\watch-helpscout.ps1 stop
```

Có thể truyền `-EnvFile` và `-CredentialsEnvFile` để chỉ định tệp môi trường khác. Xem `watch.err` để biết lỗi API hoặc lỗi khởi chạy, `watch.log` để xem mã yêu cầu đã tiếp nhận, và `watch-update.log` để theo dõi quá trình tự cập nhật watcher. Dừng watcher trước khi thay thông tin xác thực.

Khi build cục bộ với marketplace `hstack-local` đã cài, chạy `node scripts/build-harnesses.mjs` để build lại `dist/`, cập nhật Claude Code, đồng bộ Cursor/Codex/Antigravity/Command Code và xếp lịch cập nhật watcher Windows trong nền (watcher tự ngừng nhận lượt mới, hoàn tất lượt đang chạy rồi nạp bản mới). Dùng `--build-only` khi chỉ cần build ra `dist/`.

### Quy tắc kiểm tra CS Dashboard trước khi sửa source

Trước khi sửa source, Benny phải kiểm tra cài đặt hoặc override của CS Dashboard cho đúng app và shop. Khi lưu Custom JS trên CS Dashboard, từ chối `MutationObserver`, `setTimeout` và mọi đoạn code tự bật/ghi đè cấu hình gốc trong App Editor ở runtime. Với lượt `[hstack] [bogo-plus]` không phải `[verify]`, Benny có quyền lưu `wizz_custom.cart_refresh_script` khi trống (hoặc backup và ghi đè khi sửa lỗi cart refresh). Xác minh override UI/CSS/JS trên widget render thật ở theme shop khách. Nếu chọn sửa source, ghi chú kết quả phải nêu rõ cài đặt đã kiểm tra và lý do phương án CS Dashboard không đáp ứng yêu cầu.
