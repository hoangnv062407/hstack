# From a Help Scout ticket to a fix with Benny

> Vietnamese: [Read this page in Vietnamese](../vi/guide/04-benny.md)

Benny automates (or runs on request) the path from a Help Scout ticket through reproduction, repair, evidence capture, and a draft PR. This guide describes the workspace layout, per-app configuration, and the supporting scripts.

## 1. Workspace layout

Example with the workspace root at `D:\Code\Agapi`:

```text
D:\Code\Agapi\
├── hstack\                         # hstack source and the .env file
├── benny-config\                   # Per-app Benny configuration (<app-id>.json)
│   ├── bogo-plus.json
│   ├── snap-b2b.json
│   └── ...
├── bogo-plus\                      # App repositories (with docs/support/staging-feature-map.md)
├── snap-b2b\
└── .benny-worktrees\               # Isolated worktrees created when source changes are needed
```

## 2. `benny-config/<app>.json`

Use `hstack-setup-benny` or copy the [example configuration](../../automations/benny/templates/configuration.example.json) to create a config for each app.

### Main fields

- **`repository`**:
  - `github`: the repository name as `OWNER/REPO`.
  - `baseBranch`: the base branch for worktrees and PRs (for example `main`).
  - `localPath`: the path from the workspace root to the local repository (for example `"bogo-plus"` or `"snap-cart-drawer"`).
- **`worktree`** *(optional, used when the agent calls `benny-worktree.mjs`)*:
  - `root`: the directory that holds worktrees (default `".benny-worktrees"`).
  - `packageManager`: `"npm"`, `"pnpm"`, or `"yarn"`.
  - `installCommand`: the dependency install command (for example `"npm ci"` or `"pnpm install --frozen-lockfile"`).
  - `buildCommand`: the asset/extension build command (may be `null` when unused).
  - `overrideAssets`: file paths after a build (relative to the worktree root) that the agent can load directly into Chrome Local Overrides.
  - `targets`: for repositories with several independent sub-projects (such as `theme-extensions/*` in `snap-b2b` and `wi2b`). Each entry has `cwd`, `installCommand`, `buildCommand`, and `overrideAssets`.
- **`helpScout`**: `origin` (`https://secure.helpscout.net`) and `mailbox` (the mailbox name).
- **`verificationSkill`** *(optional)*: a relative path to the app's own verification `SKILL.md`.
- **`localDev`** *(optional, used by `benny-local-dev.mjs` for `hoang2nd.myshopify.com`)*: `devCommand`, `devArgs`, `webPort`, `hmrPort`, `localhostPort`, `dockerContainers`, `requiredPorts`, and `adminUrl`.
- **`staging`**:
  - `origin`: the HTTPS origin of the staging shop (for example `https://production-ykwcxpee.myshopify.com`).
  - `storefrontOrigins` *(optional)*: additional storefront origins.
  - `marker`: `{ "selector", "attribute", "value" }` to confirm the correct theme/staging environment before acting.
  - `featureMap`: a relative path to the app's feature map (for example `"bogo-plus/docs/support/staging-feature-map.md"`).
  - `checkout`: `{ "origins", "myshopifyDomain" }`.
  - `themeEditor` *(optional)*: `{ "store", "themeId" }`.

Example `targets` declaration for a multi-project repository such as `snap-b2b`:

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

### Validating a config before a run

Always run `preflight.mjs validate` from the **workspace root** (the directory that holds the app repositories, for example `D:\Code\Agapi`):

```sh
node hstack/automations/benny/scripts/preflight.mjs benny-config/bogo-plus.json validate
```

## 3. Benny helper scripts

In an installed bundle the scripts live under `<benny-scripts>` (`benny/scripts/`). Do not write throwaway scripts for the following jobs:

| Script / command | Purpose | When to use |
| --- | --- | --- |
| `helpscout-intake.mjs bootstrap KEY [APP_ID...]` | Combine `resume`, attachment counting, `route`, config loading, and `preflight` in one call | At the start of every ticket run |
| `helpscout-intake.mjs attachments KEY [OUTDIR] [--ids ID1,ID2]` | Download all (or selected) conversation attachments (defaults to `HSTACK_BENNY_RAW_DIR/attachments`) | When the ticket has images/videos to inspect |
| `helpscout-intake.mjs verify-note KEY` | Re-read the receipt-owned note and parse its state, section, attachments, and `@mention` state | When verifying that a note was posted or while debugging |
| `helpscout-intake.mjs stage KEY PHASE "DETAIL"` | Record a phase transition and update the receipt-owned Internal Note | Before triage and each phase change |
| `benny-local-dev.mjs start\|stop\|status <config> [worktree]` | Start Docker/DB/Redis and `shopify app dev` on `hoang2nd` (with `--use-localhost` fallback if Cloudflare Quick Tunnel is rate-limited) | When verifying Embedded Admin UI or backend routes |
| `run-agent-pointer.mjs attach\|caption\|press\|clear` | Render the Benny cursor and Vietnamese caption overlay during screencasts | Before `screencast_start` and after stopping |
| `benny-worktree.mjs prepare <config> <key> [--target <name>] [--build]` | Create an isolated linked worktree, confirm `node_modules` is not a symlink/junction, install dependencies, and build with `--build` | The watcher pre-creates the root worktree at startup; run manually only if missing or when a `--target` sub-project is needed |
| `benny-worktree.mjs build <config> <worktree> [--target <name>]` | Rebuild after a code change and return the `overrideAssets` list | Before re-verifying the fix |
| `benny-worktree.mjs remove <config> <worktree>` | Remove a run's worktree | When cleaning up after a run |
| `open-shopify-admin.mjs <myshopify-domain>` | Open or reuse a Shopify Admin tab through the Partner Dashboard | When a merchant Admin page is needed |
| `fill-shopify-totp.mjs` | Fill the Shopify 2FA code from `HSTACK_SHOPIFY_TOTP_SECRET` | When Admin asks for 2FA |
| `sign-in-cs-dashboard.mjs <app\|staging>` | Sign in to a CS Dashboard or unlock the staging storefront password | When checking/fixing a CS Dashboard or a staging `/password` page |
| `annotate-evidence.py image\|trim` | Crop, frame, and annotate images; trim MP4 clips | Preparing evidence for `HSTACK_BENNY_EVIDENCE_DIR` |
| `benny-repair-worker.mjs investigate\|implement <worktree>` | Run a scope-locked subagent that investigates or edits code in the worktree | When changing shared code |

## 4. Running the steps manually (without the watcher)

1. Open the right conversation in the signed-in Help Scout Chrome session.
2. Run `hstack-triage-issue-reports` with the open conversation and the config path. A `ready` result provides the symptom, expected behavior, failure markers, and fixtures to build. When data is missing, keep the result at `needs-evidence` or `blocked`.
3. Run `hstack-reproduce-and-fix-issues` with the `ready` result and the same config. Benny checks the CS Dashboard first, uses `wizz-support` tagged-account tests / `Live - Wizz Support` draft themes / third-party read-only investigation when applicable, runs `bogo-cart-refresh` on non-`[verify]` BOGO+ runs, and stores all logs/raw captures/evidence/temp files under `HSTACK_BENNY_RUN_DIR`. When every check passes, Benny opens a draft PR with the Help Scout ticket URL in the body (or empty if no ticket URL).

See the full rules in the [Benny policy](../../automations/benny/policy.md) and the watcher setup (standardizing on repo `.env`) in [07 · Help Scout intake](07-helpscout-intake.md).
