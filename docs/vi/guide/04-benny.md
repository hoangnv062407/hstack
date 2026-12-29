# Từ ticket Help Scout đến bản sửa với Benny

> Bản tiếng Anh: [English](../../guide/04-benny-workflow.md)

Benny tự động hóa (hoặc chạy theo yêu cầu) quy trình từ ticket Help Scout đến tái hiện, sửa lỗi, quay/chụp bằng chứng và mở draft PR. Tài liệu này mô tả cấu trúc workspace, cấu hình từng app và các script hỗ trợ.

## 1. Cấu trúc workspace

Ví dụ với workspace gốc `D:\Code\Agapi`:

```text
D:\Code\Agapi\
├── hstack\                         # Mã nguồn hstack và tệp .env
├── benny-config\                   # Cấu hình Benny cho từng app (<app-id>.json)
│   ├── bogo-plus.json
│   ├── snap-b2b.json
│   └── ...
├── bogo-plus\                      # Repo từng app (chứa docs/support/staging-feature-map.md)
├── snap-b2b\
└── .benny-worktrees\               # Worktree cô lập được tạo khi cần sửa code
```

## 2. Cấu hình `benny-config/<app>.json`

Dùng `hstack-setup-benny` hoặc chép từ [config mẫu](../../../automations/benny/templates/configuration.example.json) để tạo config cho từng app.

### Các trường chính

- **`repository`**:
  - `github`: tên repo dạng `OWNER/REPO`.
  - `baseBranch`: nhánh gốc để tạo worktree và PR (ví dụ `main`).
  - `localPath`: đường dẫn tương đối từ gốc workspace đến repo local (ví dụ `"bogo-plus"` hoặc `"snap-cart-drawer"`).
- **`worktree`** *(tùy chọn, dùng khi agent gọi `benny-worktree.mjs`)*:
  - `root`: thư mục chứa các worktree (mặc định `".benny-worktrees"`).
  - `packageManager`: `"npm"`, `"pnpm"`, hoặc `"yarn"`.
  - `installCommand`: lệnh cài dependencies (ví dụ `"npm ci"` hoặc `"pnpm install --frozen-lockfile"`).
  - `buildCommand`: lệnh build asset/extension (có thể đặt `null` nếu không dùng).
  - `overrideAssets`: mảng đường dẫn file asset sau khi build (tính từ gốc worktree) để agent đưa thẳng vào Chrome Local Overrides.
  - `targets`: dùng cho repo chứa nhiều sub-project độc lập (như `theme-extensions/*` trong `snap-b2b` và `wi2b`). Mỗi entry gồm `cwd`, `installCommand`, `buildCommand`, `overrideAssets`.
- **`helpScout`**: `origin` (`https://secure.helpscout.net`) và `mailbox` (tên hộp thư).
- **`verificationSkill`** *(tùy chọn)*: đường dẫn tương đối tới `SKILL.md` kiểm chứng riêng của app.
- **`localDev`** *(tùy chọn, dùng cho `benny-local-dev.mjs` trên `hoang2nd.myshopify.com`)*: `devCommand`, `devArgs`, `webPort`, `hmrPort`, `localhostPort`, `dockerContainers`, `requiredPorts` và `adminUrl`.
- **`staging`**:
  - `origin`: HTTPS origin của shop staging (ví dụ `https://production-ykwcxpee.myshopify.com`).
  - `storefrontOrigins` *(tùy chọn)*: danh sách origin storefront bổ sung.
  - `marker`: `{ "selector", "attribute", "value" }` để xác nhận đúng theme/môi trường staging trước khi thao tác.
  - `featureMap`: đường dẫn tương đối tới file feature map của app (ví dụ `"bogo-plus/docs/support/staging-feature-map.md"`).
  - `checkout`: `{ "origins", "myshopifyDomain" }`.
  - `themeEditor` *(tùy chọn)*: `{ "store", "themeId" }`.

Ví dụ khai báo `targets` cho repo nhiều sub-project như `snap-b2b`:

```json
"worktree": {
  "root": ".benny-worktrees",
  "packageManager": "npm",
  "installCommand": "npm ci",
  "buildCommand": "npm run build",
  "overrideAssets": [],
  "targets": {
    "b2b-pricing": {
      "cwd": "theme-extensions/b2b-pricing",
      "installCommand": "npm ci",
      "buildCommand": "npx vite build",
      "overrideAssets": [
        "extensions/theme-extension/assets/price-edit.js",
        "extensions/theme-extension/assets/price-edit.css"
      ]
    }
  }
}
```

### Kiểm tra config trước khi chạy

Luôn chạy `preflight.mjs validate` từ **thư mục gốc workspace** (nơi chứa các repo app, ví dụ `D:\Code\Agapi`):

```sh
node hstack/automations/benny/scripts/preflight.mjs benny-config/bogo-plus.json validate
```

## 3. Các helper script của Benny

Trong gói đã cài, các script nằm dưới `<benny-scripts>` (`benny/scripts/`). Không viết script rời dùng một lần cho các việc sau:

| Script / Lệnh | Mục đích | Khi nào dùng |
| --- | --- | --- |
| `helpscout-intake.mjs bootstrap KEY [APP_ID...]` | Gộp `resume`, đếm attachment, `route`, đọc config và chạy `preflight` trong 1 lệnh | Đầu mỗi lượt chạy ticket |
| `helpscout-intake.mjs attachments KEY [OUTDIR] [--ids ID1,ID2]` | Tải toàn bộ (hoặc theo ID) tệp đính kèm từ conversation (mặc định vào `HSTACK_BENNY_RAW_DIR/attachments`) | Khi ticket có ảnh/video đính kèm cần xem |
| `helpscout-intake.mjs verify-note KEY` | Đọc lại receipt-owned note, parse trạng thái, section, attachment và trạng thái `@mention` | Khi cần xác minh note đã đăng hoặc debug |
| `helpscout-intake.mjs stage KEY PHASE "DETAIL"` | Ghi chuyển công đoạn và cập nhật Internal Note sở hữu | Trước triage và mỗi lần đổi giai đoạn |
| `benny-local-dev.mjs start\|stop\|status <config> [worktree]` | Khởi chạy Docker/DB/Redis và `shopify app dev` trên `hoang2nd` (tự fallback `--use-localhost` khi Cloudflare Quick Tunnel bị rate-limit) | Khi kiểm chứng Embedded Admin UI hoặc backend routes |
| `run-agent-pointer.mjs attach\|caption\|press\|clear` | Hiển thị con trỏ Benny và phụ đề tiếng Việt khi quay video | Trước `screencast_start` và sau khi dừng quay |
| `benny-worktree.mjs prepare <config> <key> [--target <name>] [--build]` | Tạo linked worktree cô lập, kiểm tra `node_modules` không phải symlink/junction, cài dependencies và build nếu có `--build` | Watcher tự tạo sẵn worktree gốc khi khởi chạy; chỉ gọi thủ công nếu thiếu hoặc cần `--target` sub-project |
| `benny-worktree.mjs build <config> <worktree> [--target <name>]` | Build lại sau khi sửa code và trả về danh sách `overrideAssets` | Trước khi kiểm chứng lại bản sửa |
| `benny-worktree.mjs remove <config> <worktree>` | Gỡ worktree thuộc run | Khi dọn dẹp kết thúc run |
| `open-shopify-admin.mjs <myshopify-domain>` | Mở hoặc tái sử dụng tab Shopify Admin qua Partner Dashboard | Khi cần vào Admin merchant |
| `fill-shopify-totp.mjs` | Tự điền mã 2FA Shopify từ `HSTACK_SHOPIFY_TOTP_SECRET` | Khi Admin yêu cầu xác thực 2FA |
| `sign-in-cs-dashboard.mjs <app\|staging>` | Đăng nhập CS Dashboard hoặc mở khóa mật khẩu storefront staging | Khi cần kiểm tra/sửa CS Dashboard hoặc staging `/password` |
| `annotate-evidence.py image\|trim` | Cắt/đóng khung/chú thích ảnh và cắt clip MP4 | Chuẩn bị bằng chứng trước khi đưa vào `HSTACK_BENNY_EVIDENCE_DIR` |
| `benny-repair-worker.mjs investigate\|implement <worktree>` | Chạy subagent điều tra/sửa code bị khóa phạm vi trong worktree | Khi sửa shared-code |

## 4. Chạy thủ công từng bước (không qua watcher)

1. Mở đúng conversation trong phiên Chrome đã đăng nhập Help Scout.
2. Chạy `hstack-triage-issue-reports` với conversation đang mở và đường dẫn config. Kết quả `ready` cung cấp triệu chứng, hành vi mong đợi, dấu hiệu xác nhận lỗi và fixture cần dựng. Nếu thiếu dữ liệu, giữ kết quả `needs-evidence` hoặc `blocked`.
3. Chạy `hstack-reproduce-and-fix-issues` với kết quả `ready` và cùng config. Benny kiểm tra CS Dashboard trước, dùng `wizz-support` / draft theme `Live - Wizz Support` / điều tra read-only app bên thứ ba khi phù hợp, chạy `bogo-cart-refresh` cho các lượt BOGO+ không phải `[verify]`, và lưu toàn bộ log/raw/evidence/tmp trong `HSTACK_BENNY_RUN_DIR`. Nếu đạt toàn bộ kiểm tra, Benny mở draft PR với link ticket Help Scout trong body (hoặc rỗng nếu không có link ticket).

Xem đầy đủ quy tắc tại [Benny policy](../../../automations/benny/policy.md) và cấu hình chạy nền (chuẩn hóa dùng `.env` của repo) tại [07 · Tiếp nhận yêu cầu từ Help Scout](07-tiep-nhan-helpscout.md).
