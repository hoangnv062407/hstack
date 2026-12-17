# hstack

> English: [README in English](README.md)

hstack đóng gói các playbook kỹ thuật phỏng theo [pstack](https://github.com/cursor/plugins/tree/main/pstack), cùng luồng hỗ trợ Help Scout chạy local cho phát triển Shopify và các shop staging.

Đọc [tài liệu hstack](docs/vi/README.md) ([English](docs/README.md)) để xem hướng dẫn cài đặt, adapter theo harness, kiểm chứng bản sửa và luồng Benny.

## Bắt đầu nhanh

Yêu cầu Node.js 22 trở lên và ít nhất một harness được hỗ trợ.

```sh
npm run setup
# hoặc: node scripts/setup.mjs
```

Script setup kiểm tra Node.js, tạo `.env` từ `.env.example` nếu chưa có, build `dist/`, rồi cài hoặc đồng bộ vào mọi harness phát hiện được:

- **Claude Code** — đăng ký marketplace `hstack-local` trỏ tới `dist/claude-code` và cài `hstack@hstack-local` ở scope user.
- **Cursor** — đồng bộ vào `~/.cursor/plugins/local/hstack/`.
- **Codex CLI** — đồng bộ skill và agent `hstack-*` vào `~/.agents/` và `~/.codex/agents/`.
- **Antigravity** — đồng bộ vào `~/.gemini/config/`.
- **Command Code** — đồng bộ skill và agent `hstack-*` vào `~/.commandcode/skills/` và `~/.commandcode/agents/`, tài liệu vào `~/.commandcode/hstack/`.

Tùy chọn: `--check` chỉ kiểm tra `dist/` mà không build hay cài, `--skip-build` chỉ in tóm tắt, `--no-env` bỏ qua bước tạo `.env`, `--help` in hướng dẫn.

Mở phiên mới và gọi skill theo cú pháp của harness. Generator ghi đúng cú pháp này vào mọi skill và agent trong gói.

| Harness | Cách gọi |
| --- | --- |
| Claude Code | `/hstack:<skill>` — ví dụ `/hstack:hstack-help`, `/hstack:hstack-setup` |
| Cursor | `/hstack-<skill>` — ví dụ `/hstack-help`, `/hstack-setup` |
| Codex CLI | `$hstack-<skill>` — ví dụ `$hstack-help`, `$hstack-setup` |
| Antigravity | `/hstack-<skill>` — ví dụ `/hstack-help`, `/hstack-setup` |
| Command Code | `/hstack-<skill>` — ví dụ `/hstack-help`, `/hstack-setup` |

## Build

Generator chỉ dùng thư viện chuẩn của Node.js.

```sh
node scripts/build-harnesses.mjs            # build, rồi cài/cập nhật các harness phát hiện được
node scripts/build-harnesses.mjs --build-only
node scripts/build-harnesses.mjs --check
npm run build
npm run check
```

Sửa `core/`, `adapters/`, `automations/benny/`, `manifests/` hoặc `docs/` rồi build lại. Thư mục `dist/` do build quản lý. Khi triển khai, chép nguyên layout của harness đã chọn, gồm cả adapter và tài liệu đi kèm.

Lệnh build thường (`node scripts/build-harnesses.mjs` hoặc `npm run build`) cũng tự cài hoặc đồng bộ mọi harness phát hiện được. `--build-only` chỉ ghi `dist/` mà không chạm vào harness đã cài. Các bước copy trong bảng là phương án thủ công khi không nhận ra harness hoặc khi cần cài riêng trong workspace.

| Harness | Cách cài | Triage hỗ trợ |
| --- | --- | --- |
| Cursor | `node scripts/setup.mjs` đồng bộ `dist/cursor/` vào `~/.cursor/plugins/local/hstack/`; bật hstack trong Customize. | `/hstack-triage-issue-reports` |
| Claude Code | `node scripts/setup.mjs` đăng ký marketplace local và cài `hstack@hstack-local`; muốn thử một lần thì dùng `claude --plugin-dir ./dist/claude-code`. | `/hstack:hstack-triage-issue-reports` |
| Codex CLI | `node scripts/setup.mjs` đồng bộ skill và agent `hstack-*` vào `~/.agents/` và `~/.codex/agents/`. Muốn cài trong workspace thì chép từ `dist/codex/` và gộp `AGENTS.md`. | `$hstack-triage-issue-reports` |
| Antigravity | `node scripts/setup.mjs` đồng bộ vào `~/.gemini/config/`. Muốn cài trong workspace thì chép từ `dist/antigravity/` và gộp `.agents/AGENTS.md`. | `/hstack-triage-issue-reports` |
| Command Code | `node scripts/setup.mjs` đồng bộ skill và agent `hstack-*` vào `~/.commandcode/skills/` và `~/.commandcode/agents/`, tài liệu vào `~/.commandcode/hstack/`. Muốn cài trong workspace thì chép từ `dist/command-code/.commandcode/` và gộp `.commandcode/AGENTS.md`. | `/hstack-triage-issue-reports` |

Nếu một checkout dùng chung Codex và Antigravity, cài cây skill và tài liệu chung một lần, giữ cả hai thư mục agent, rồi làm theo adapter của harness đang dùng.

Dùng `hstack-mode` cho công việc kỹ thuật thông thường. Với hỗ trợ, bắt đầu bằng `hstack-setup-benny` và [luồng Benny](automations/benny/README.md). Benny cần quyền truy cập trực tiếp Chrome DevTools MCP vào phiên Chrome local đang đăng nhập, trên một bề mặt làm việc đã được duyệt. Các tuyến staging cần đúng origin staging, một marker quan sát được và preview chạy được code đang kiểm. Help Scout mặc định chỉ đọc. Đường xuất bản là một draft PR đã kiểm chứng với thân rỗng.

Mã nguồn đi kèm [giấy phép hstack](LICENSE). Skill `deslop` đi kèm giữ giấy phép riêng của upstream trong thư mục skill.

Để nhân viên hỗ trợ tự gửi yêu cầu, xem [cách gọi Benny từ ticket Help Scout](docs/vi/guide/08-goi-benny-tu-ticket.md) và [hướng dẫn cài watcher](docs/vi/guide/07-tiep-nhan-helpscout.md).
