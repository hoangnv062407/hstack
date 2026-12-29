# Cài đặt hstack

> Bản tiếng Anh: [English](../../guide/01-installation.md)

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
| Harness / Runner CLI | Claude Code (`claude.exe`), Codex CLI, Cursor, Antigravity hoặc Command Code (`cmdc`) đã đăng nhập | Thực thi skill và chạy agent Benny nền. |

Kiểm tra nhanh phiên bản Node.js bằng `node -v`. Nếu thấp hơn 22, cài bản mới trước khi chạy bước tiếp theo.

## 2. Cài đặt bằng một lệnh

Từ thư mục mã nguồn `hstack`, chạy:

```sh
npm run setup
```

Hoặc gọi trực tiếp để không phụ thuộc npm:

```sh
node scripts/setup.mjs
```

Script `setup.mjs` thực hiện lần lượt:

1. Kiểm tra Node.js từ bản 22 trở lên.
2. Tạo `.env` từ `.env.example` nếu chưa có. Tệp có sẵn không bị ghi đè.
3. Build `dist/` từ `core/`, `adapters/`, `automations/benny/`, `manifests/` và `docs/`.
4. Cài hoặc đồng bộ vào từng harness có trên máy:
   - **Claude Code**: đăng ký marketplace `hstack-local` trỏ tới `dist/claude-code` và cài `hstack@hstack-local` ở scope user. Lần build sau tự cập nhật khi nội dung đổi.
   - **Cursor**: đồng bộ vào `~/.cursor/plugins/local/hstack/`.
   - **Codex CLI**: đồng bộ skill/agent `hstack-*` vào `~/.agents/` và `~/.codex/agents/`.
   - **Antigravity**: đồng bộ vào `~/.gemini/config/`.
   - **Command Code**: đồng bộ skill và agent `hstack-*` vào `~/.commandcode/skills/` và `~/.commandcode/agents/`, tài liệu vào `~/.commandcode/hstack/`.

Các cờ hữu ích:

| Cờ | Tác dụng |
| --- | --- |
| `--check` | Chỉ kiểm tra `dist/` khớp với mã nguồn; không build, không cài. |
| `--skip-build` | Bỏ qua bước build, chỉ in tóm tắt môi trường và cú pháp gọi lệnh. |
| `--no-env` | Không tạo `.env` từ `.env.example`. |
| `--help` | In hướng dẫn sử dụng. |

Nếu chỉ muốn tự build thủ công, dùng generator trực tiếp:

```sh
node scripts/build-harnesses.mjs --build-only   # chỉ sinh dist/, không cài
node scripts/build-harnesses.mjs                # build rồi cài/đồng bộ mọi harness có trên máy
node scripts/build-harnesses.mjs --check        # xác nhận dist/ khớp nguồn
```

### Cập nhật sau khi sửa hstack

Sau mỗi lần sửa mã nguồn, chạy lại:

```sh
npm run build
```

Lệnh này build lại `dist/`, cập nhật plugin Claude Code khi nội dung đổi, đồng bộ Cursor/Codex/Antigravity/Command Code, và xếp lịch cập nhật watcher Help Scout nếu đang chạy. Mở phiên mới để dùng bản vừa cài (Benny tự mở phiên mới cho mỗi ticket).

## 3. Cú pháp gọi skill theo harness

Tên skill trong mã nguồn và tài liệu luôn có dạng `hstack-<tên>`. Chỉ tiền tố gọi lệnh thay đổi theo harness:

| Harness | Cú pháp | Ví dụ help | Ví dụ setup model |
| --- | --- | --- | --- |
| Claude Code | `/hstack:<tên-skill>` | `/hstack:hstack-help` | `/hstack:hstack-setup` |
| Cursor | `/hstack-<tên-skill>` | `/hstack-help` | `/hstack-setup` |
| Codex CLI | `$hstack-<tên-skill>` | `$hstack-help` | `$hstack-setup` |
| Antigravity | `/hstack-<tên-skill>` | `/hstack-help` | `/hstack-setup` |
| Command Code | `/hstack-<tên-skill>` | `/hstack-help` | `/hstack-setup` |

Generator tự viết đúng cú pháp này vào mọi `SKILL.md`, agent và tài liệu Benny của gói. Khi thêm tài liệu mới, viết tên skill dạng `hstack-<tên>` trong câu và tra bảng trên khi cần lệnh gọi cụ thể, để không lặp lại tình trạng `/hstack-mode` bị dùng sai harness.

### Cài thủ công theo harness (dự phòng)

Dùng phần này khi `setup.mjs` không nhận ra harness hoặc khi cần cài trên máy không có quyền chạy script.

| Harness | Cài đặt | Gọi help skill |
| --- | --- | --- |
| Cursor | Chép nội dung `dist/cursor/` vào `~/.cursor/plugins/local/hstack/`, rồi bật hstack trong Customize. | `/hstack-help` |
| Claude Code | Từ mã nguồn hstack, chạy `claude --plugin-dir ./dist/claude-code` để thử; hoặc thêm marketplace local rồi cài như bên dưới. | `/hstack:hstack-help` |
| Codex CLI | Từ `dist/codex/`, chép `.agents/skills/hstack-*`, `.agents/hstack/` và `.codex/agents/hstack-*.toml` vào đúng vị trí trong workspace đích. Gộp phần hướng dẫn từ `AGENTS.md` của gói vào file hiện có. | `$hstack-help` hoặc chọn trong `/skills` |
| Antigravity | Từ `dist/antigravity/`, chép `.agents/skills/hstack-*`, `.agents/hstack/` và `.agents/agents/hstack-*.md` vào đúng vị trí trong workspace đích. Gộp hướng dẫn từ `.agents/AGENTS.md` của gói vào file đích. | `/hstack-help` |
| Command Code | Từ `dist/command-code/`, chép `.commandcode/skills/hstack-*`, `.commandcode/hstack/` và `.commandcode/agents/hstack-*.md` vào workspace đích, hoặc chép vào `~/.commandcode/` để dùng cho mọi project. Gộp `.commandcode/AGENTS.md` khi cài trong workspace. | `/hstack-help` |

Với Claude Code, nếu chọn cài qua marketplace local, chạy hai lệnh sau từ thư mục mã nguồn `hstack`:

```sh
claude plugin marketplace add ./dist/claude-code
claude plugin install hstack@hstack-local --scope user
```

Nếu một repo dùng cả Codex và Antigravity, cài cây skill và tài liệu chung một lần rồi giữ cả hai thư mục agent. Tên `hstack-*` cho phép cài hstack cùng pstack.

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
        "D:/Code/Agapi",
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

Sau đó mở phiên harness mới và gọi help skill theo [bảng cú pháp](#3-cú-pháp-gọi-skill-theo-harness) để kiểm tra skill đã nạp. Thử gọi `list_pages` qua Chrome DevTools MCP để chắc chắn kết nối trình duyệt hoạt động. Nếu cần đổi model mặc định theo vai trò, gọi skill setup (`/hstack:hstack-setup`, `/hstack-setup` hoặc `$hstack-setup` tùy harness).

- [Tiếp theo · Dùng hstack-mode](02-dung-hstack-mode.md)
- [Thiết lập Benny & cấu hình từng app](04-benny.md)
