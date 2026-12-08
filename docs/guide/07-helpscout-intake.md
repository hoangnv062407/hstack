# Tiếp nhận yêu cầu từ Help Scout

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

## Cấu hình watcher

Khai báo các biến môi trường sau cho chương trình theo dõi.

| Biến | Giá trị |
| --- | --- |
| `HELPSCOUT_ACCESS_TOKEN` | Mã truy cập Inbox API. Nếu dùng OAuth theo thông tin xác thực của ứng dụng, đặt `HELPSCOUT_APP_ID` và `HELPSCOUT_APP_SECRET`. |
| `HSTACK_HELPSCOUT_MAILBOX_ID` | ID dạng số của hộp thư. |
| `HSTACK_HELPSCOUT_OPERATOR_IDS` | Danh sách ID nhân viên được phép gửi yêu cầu, phân cách bằng dấu phẩy. |
| `HSTACK_HELPSCOUT_SINCE` | Mốc bắt đầu quét theo ISO 8601, có múi giờ. |
| `HSTACK_BENNY_RUNNER` | Đường dẫn tuyệt đối đến chương trình runner đã cấu hình quyền và công cụ. Ví dụ dùng executable Codex. |
| `HSTACK_BENNY_RUNNER_ARGS` | Mảng JSON các đối số đứng trước prompt, ví dụ `["exec"]` cho Codex. |
| `HSTACK_BENNY_APP_ROUTES` | Đường dẫn tuyệt đối đến JSON ánh xạ ID app sang đường dẫn tuyệt đối của config Benny tương ứng. |
| `HSTACK_BENNY_CONFIGURATION` | Đường dẫn tuyệt đối đến config Benny khi watcher phục vụ một app và không khai báo bảng định tuyến. |
| `HSTACK_BENNY_WORKSPACE` | Đường dẫn tuyệt đối đến workspace đã cài skill và cấu hình Benny. |
| `HSTACK_HELPSCOUT_STATE_DIR` | Thư mục riêng để lưu trạng thái lâu dài, nằm ngoài Git. Dùng chung thư mục này cho các phiên quét cùng hộp thư. |
| `HSTACK_CLAUDE_TRANSCRIPTS` | Tùy chọn nếu thư mục phiên Claude khác mặc định `~/.claude/projects/D--Agapi`. Watcher đọc thư mục này để trả lời `[usage]`. |
| `HSTACK_SHOP_TEST_EMAIL` | Email test dự phòng khi chưa có tệp danh sách tài khoản Shop. Lưu trong tệp môi trường riêng của watcher. |

Benny đọc `%LOCALAPPDATA%/hstack-helpscout/shop-test-accounts.json` khi chọn tài khoản Shop. Tệp riêng này chứa một mảng JSON các địa chỉ email được phép dùng. Benny ưu tiên phiên Chrome đã đăng nhập đúng một tài khoản trong danh sách và kiểm tra danh tính trước khi thao tác. Nếu công việc cần mã qua Gmail, Benny chỉ dùng hộp thư khớp với tài khoản đang xác minh.

Dùng tùy chọn `--env-file` của Node.js để nạp `watch.env`. Để quét một lượt, chạy `node automations/benny/scripts/helpscout-intake.mjs intake` từ thư mục gốc của hstack. Trong gói đã cài đặt, chương trình nằm tại `benny/scripts/helpscout-intake.mjs` bên dưới thư mục tài liệu của môi trường chạy agent.

Benny lưu video MP4 hoặc ảnh PNG/JPEG đã duyệt vào `HSTACK_BENNY_EVIDENCE_DIR`. Khi lượt chạy kết thúc, watcher tự đính kèm file dưới 10 MB vào đúng ghi chú nội bộ và đọc lại ghi chú để xác minh trước khi ping hoàn thành. Lượt chạy thủ công có thể dùng `node <intake-helper> attach KEY <đường-dẫn-tuyệt-đối>`.

Với mailbox nhiều app, khai báo bảng định tuyến theo dạng `{"app-id":"D:/workspace/app.benny.json"}`. ID dùng chữ thường, số và dấu gạch nối. Benny đối chiếu app đã chỉ định với nội dung ticket. Nếu không có ID hợp lệ, Benny dùng lệnh `route` để phân loại. Ticket thiếu thông tin hoặc có nhiều app khả dĩ dừng ở triage. Config cần qua preflight trước khi tái hiện trên staging.

Mỗi lượt tiếp nhận xử lý một ghi chú và lưu bản ghi theo ID cuộc hội thoại và ID ghi chú kích hoạt. Agent điều phối đọc ticket, lược bỏ thông tin nhạy cảm trước khi bàn giao và cập nhật tiến độ hoặc kết quả trên ghi chú tiếp nhận. Tài khoản API cần quyền tạo và sửa ghi chú. Help Scout lưu lịch sử chỉnh sửa. API hỗ trợ tạo và cập nhật ghi chú đã đăng. Khi cần xóa ghi chú do agent tạo, yêu cầu agent điều phối thao tác trên giao diện Help Scout qua Chrome DevTools MCP. Agent sẽ đối chiếu bản ghi đã lưu với đúng ID ghi chú trước khi xóa.

Watcher lưu đầu ra và mã thoát của runner trong `runner-logs/<KEY>.log` bên dưới thư mục trạng thái riêng. Sau khi runner thoát, watcher đọc lại ghi chú đã tiếp nhận. Nếu ghi chú vẫn ở trạng thái tiếp nhận hoặc đang xử lý, watcher ghi trạng thái gặp lỗi vào chính ghi chú đó. Giữ riêng các file log vì chúng có thể chứa chi tiết xử lý nội bộ.

Watcher ghi các mốc tiếp nhận, xếp hàng, bắt đầu và kết thúc vào `<KEY>.events.jsonl`. Khi chuyển công đoạn, Benny gọi `stage KEY PHASE DETAIL` để lưu mốc vào `<KEY>.stages.jsonl` và nhật ký sự kiện, đồng thời cập nhật note tiến độ gốc trên Help Scout.

Nếu hệ thống đã lưu ý định tiếp nhận nhưng chưa lưu được ID ghi chú phản hồi, hãy kiểm tra cuộc hội thoại trên Help Scout trước khi thử lại. Lệnh POST có thể đã tạo ghi chú dù chương trình không nhận được phản hồi. Dùng `resume KEY` để đọc lại một yêu cầu đã tiếp nhận.

## Chạy chương trình theo dõi trong terminal

Sau khi nạp các biến môi trường, chạy lệnh sau từ thư mục gốc của hstack.

```powershell
node automations/benny/scripts/helpscout-intake.mjs watch
```

Watcher bắt đầu vòng quét khoảng mỗi 20 giây khi API đáp ứng kịp. Vòng đầu dùng mốc `HSTACK_HELPSCOUT_SINCE`. Các vòng sau chỉ lấy ticket có thay đổi kể từ mốc quét đã lưu, lùi thêm hai phút để đọc lại các thay đổi sát ranh giới. Biên nhận theo ID note giúp tránh chạy trùng. Khi Help Scout trả `429`, watcher đợi 60 giây rồi thử lại từ mốc trước. Khi đến lượt, runner mở workspace đã cấu hình và chạy skill `hstack-helpscout-intake`. Nếu runner lỗi, watcher ghi lỗi cho yêu cầu tương ứng và tiếp tục phục vụ các lượt khác. Nhấn **Ctrl+C** để dừng nhận yêu cầu mới và chờ các lượt đã nhận hoàn tất. Giữ nguyên thư mục trạng thái khi khởi động lại.

## Chạy nền trên Windows

Tạo tệp `%LOCALAPPDATA%\hstack-helpscout\watch.env` một lần. Khai báo `HSTACK_HELPSCOUT_MAILBOX_ID`, `HSTACK_HELPSCOUT_OPERATOR_IDS`, thông tin xác thực OAuth và các biến runner trong bảng trên. Script khởi chạy tự lưu mốc quét ban đầu, trạng thái và nhật ký bên dưới cùng thư mục.

```powershell
.\automations\benny\scripts\watch-helpscout.ps1 start
.\automations\benny\scripts\watch-helpscout.ps1 status
.\dist\claude-code\hstack\benny\scripts\watch-helpscout.ps1 update
.\automations\benny\scripts\watch-helpscout.ps1 stop
```

Trong gói đã cài đặt, chạy `watch-helpscout.ps1` nằm cạnh `helpscout-intake.mjs`. Có thể dùng `-EnvFile` để chỉ định tệp cấu hình khác. Xem `watch.err` để biết lỗi API hoặc lỗi khởi chạy và `watch.log` để lấy mã các yêu cầu đã tiếp nhận. Dừng chương trình theo dõi trước khi thay thông tin xác thực.

Khi build cục bộ với marketplace `hstack-local` đã được cài, `node scripts/build-harnesses.mjs` cập nhật Claude Code và xếp lịch cập nhật watcher Windows trong nền. Watcher tạm ngừng nhận lượt mới, hoàn tất các lượt đang chạy và đã xếp hàng, rồi nạp bản mới và tiếp tục quét từ mốc đã lưu. Xem `watch-update.log` để biết tiến độ. Lệnh `update` ở trên dùng cho trường hợp cần cập nhật watcher riêng. Dùng `--build-only` khi chỉ cần tạo gói build cục bộ.

### CS Dashboard credentials

Trước khi sửa source, Benny phải kiểm tra cài đặt hoặc override của CS Dashboard cho đúng app và shop. Nếu có phương án phù hợp, Benny kiểm chứng trước trên staging hoặc bằng thử nghiệm cục bộ trong trình duyệt. Nếu chọn sửa source, note kết quả phải nêu cài đặt đã kiểm tra và lý do phương án CS Dashboard không đáp ứng yêu cầu.

Với staging Shopify của đội, đặt `HSTACK_STAGING_ORIGIN` và `HSTACK_STAGING_PASSWORD` trong tệp môi trường riêng của watcher. Khi staging chuyển đến `/password`, Benny dùng helper Chrome DevTools để mở khóa đúng origin đã cấu hình rồi kiểm tra marker của theme.

The Windows launcher loads `watch.env`. If you pass `-CredentialsEnvFile`, it loads that private file first. For foreground runs, pass the files to Node using separate `--env-file` options in the same order.

The runner resolves the dashboard from the selected app's `CS_DASHBOARD_<APP>_URL`, `_USERNAME`, and `_PASSWORD` variables. Use an authenticated Chrome profile, browser password manager, or an approved sign-in mechanism that supplies credentials without exposing them in tool logs.
