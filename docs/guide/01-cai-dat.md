# Cài đặt hstack

Tài liệu này hướng dẫn cài đặt trọn bộ `hstack` (các skill kỹ thuật, playbook và luồng Benny) từ đầu trên máy local.

## 1. Yêu cầu hệ thống

Chuẩn bị sẵn các công cụ sau trước khi build và cài đặt:

| Thành phần | Yêu cầu | Dùng cho |
| --- | --- | --- |
| Node.js | Từ bản 22 trở lên | Generator `build-harnesses.mjs`, watcher Help Scout và toàn bộ script Benny. |
| Git & GitHub CLI (`gh`) | Đã cài và chạy `gh auth login` | Tạo linked worktree và mở draft PR sau khi sửa code. |
| Package manager | `npm` (mặc định) và `pnpm` (nếu làm việc với repo như `buy-box-app`) | Cài dependencies và build trong worktree. |
| Python 3 + Pillow | `pip install pillow` | Script `annotate-evidence.py` cắt và gắn chú thích lên ảnh chụp. |
| `ffmpeg` | Có trong `PATH` | Cắt và nén video bằng chứng MP4 xuống dưới 10 MB. |
| Google Chrome (Windows) | Giao diện **tiếng Anh**, có profile đã đăng nhập sẵn Help Scout, Shopify Partner/Dev Dashboard, staging store và tài khoản Shop test | Chrome DevTools MCP và helper tự nhấn hộp thoại `Allow remote debugging?`. |
| Harness / Runner CLI | Claude Code (`claude.exe`), Codex CLI, Cursor hoặc Antigravity đã đăng nhập | Thực thi skill và chạy agent Benny nền. |

## 2. Build và đồng bộ gói hstack

Từ thư mục mã nguồn `hstack`, dùng `scripts/build-harnesses.mjs` (chỉ dùng thư viện chuẩn của Node.js):

```sh
node scripts/build-harnesses.mjs --build-only
node scripts/build-harnesses.mjs --check
```

Các chế độ chạy của `build-harnesses.mjs`:

- `--build-only`: chỉ sinh gói ra thư mục `dist/` mà không chép sang các thư mục cài đặt trên máy hay chạm vào watcher.
- Không truyền cờ (`node scripts/build-harnesses.mjs`): build `dist/`, tự động đồng bộ vào plugin Claude Code (`hstack@hstack-local`), Cursor, Codex, Antigravity và xếp lịch cập nhật watcher Help Scout trên Windows (`watch-helpscout.ps1 schedule`).
- `--check`: kiểm tra `dist/` khớp với mã nguồn và toàn bộ liên kết nội bộ đều hợp lệ.
- `--release`: đóng gói bản phát hành theo số phiên bản trong manifest (`--check --release` để kiểm tra bản phát hành).

## 3. Cài đặt theo từng harness

Chọn gói trong `dist/` theo harness. Giữ nguyên cây thư mục, kể cả thư mục bắt đầu bằng dấu chấm và thư mục tài liệu đi kèm.

| Harness | Cài đặt | Mở hướng dẫn trong phiên mới |
| --- | --- | --- |
| Cursor | Chép nội dung `dist/cursor/` vào `~/.cursor/plugins/local/hstack/`, rồi bật hstack trong Customize. | `/hstack-help` |
| Claude Code | Từ mã nguồn hstack, chạy `claude --plugin-dir ./dist/claude-code` để thử. Để cài qua marketplace local, thêm thư mục `dist/claude-code` làm marketplace rồi cài `hstack@hstack-local`. | `/hstack:hstack-help` |
| Codex CLI | Từ `dist/codex/`, chép `.agents/skills/hstack-*`, `.agents/hstack/` và `.codex/agents/hstack-*.toml` vào đúng vị trí trong workspace đích. Gộp phần hướng dẫn từ `AGENTS.md` của gói vào file hiện có. | `$hstack-help` hoặc chọn trong `/skills` |
| Antigravity | Từ `dist/antigravity/`, chép `.agents/skills/hstack-*`, `.agents/hstack/` và `.agents/agents/hstack-*.md` vào đúng vị trí trong workspace đích. Gộp hướng dẫn từ `.agents/AGENTS.md` của gói vào file đích. | `/hstack-help` |

Nếu một repo dùng cả Codex và Antigravity, cài cây skill và tài liệu chung một lần rồi giữ cả hai thư mục agent. Tên `hstack-*` cho phép cài hstack cùng pstack.

Với Claude Code, nếu chọn cài qua marketplace local, chạy hai lệnh sau từ thư mục mã nguồn `hstack`:

```sh
claude plugin marketplace add ./dist/claude-code
claude plugin install hstack@hstack-local
```

### Cập nhật sau khi sửa HStack

Nếu đã cài `hstack@hstack-local`, chạy lệnh sau sau mỗi lần sửa mã nguồn `hstack`:

```sh
node scripts/build-harnesses.mjs
```

Lệnh này build lại `dist/`, cập nhật plugin Claude Code khi nội dung đổi và xếp lịch cập nhật watcher Help Scout nếu đang chạy. Mở phiên mới để dùng bản vừa cài (Benny tự mở phiên mới cho mỗi ticket).

## 4. Cấu hình Chrome DevTools MCP (cho Benny & kiểm chứng trình duyệt)

Khuyến nghị dùng gói chính thức `chrome-devtools-mcp@latest` (từ v1.16+ đã có sẵn `mock_network` và `remove_network_mock` để thay cho `override_file` khi kiểm chứng asset local). Cài global để khởi chạy nhanh, hoặc chạy qua `npx`:

```sh
npm install -g chrome-devtools-mcp@latest
```

Trên Windows, Benny cần gắn Chrome DevTools MCP vào cửa sổ Chrome đang đăng nhập sẵn (không dùng `isolatedContext` cho ticket run). Để tự động xử lý hộp thoại xác nhận `Allow remote debugging?` của Chrome và bật đầy đủ công cụ override file local:

- Trỏ lệnh khởi chạy MCP server `chrome-devtools` qua wrapper `benny/scripts/chrome-mcp-with-consent.mjs` trong gói đã cài (hoặc `automations/benny/scripts/chrome-mcp-with-consent.mjs`).
- Truyền thêm `--autoConnect`, `--category-network-mocks`, và `--filesystem-root <workspace>` (để `mock_network` đọc được file build trong `.benny-worktrees/`).
- Đặt `MCP_TIMEOUT=60000` trong `.env` để không bị timeout khi trang Shopify hoặc Admin tải chậm.

Ví dụ cấu hình MCP (thay đường dẫn tuyệt đối theo máy của bạn):

```json
{
  "mcpServers": {
    "chrome-devtools": {
      "command": "node",
      "args": [
        "C:/Users/<user>/.claude/plugins/cache/hstack-local/hstack/<version>/hstack/benny/scripts/chrome-mcp-with-consent.mjs",
        "chrome-devtools-mcp",
        "--autoConnect",
        "--category-network-mocks",
        "--filesystem-root",
        "D:/Agapi",
        "--no-usage-statistics"
      ]
    }
  }
}
```

## 5. Kiểm tra nhanh sau cài đặt

Chạy các lệnh sau để xác nhận môi trường đã sẵn sàng:

```sh
node -v
python -c "import PIL; print(PIL.__version__)"
ffmpeg -version
gh auth status
```

Sau đó mở phiên harness mới, gọi `/hstack-help` (hoặc `/hstack:hstack-help`) để kiểm tra skill đã nạp, và thử gọi `list_pages` qua Chrome DevTools MCP để chắc chắn kết nối trình duyệt hoạt động. Nếu cần đổi model mặc định theo vai trò, chạy `hstack-setup`.

- [Tiếp theo · Dùng hstack-mode](02-hstack-mode.md)
- [Thiết lập Benny & cấu hình từng app](04-benny.md)
