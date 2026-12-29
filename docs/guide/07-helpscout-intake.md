# Help Scout intake

> Vietnamese: [Read this page in Vietnamese](../vi/guide/07-tiep-nhan-helpscout.md)

See the [guide to calling Benny from a ticket](08-calling-benny-from-tickets.md) for syntax, app IDs, queues, notifications, and request examples.

## Calling Benny from a ticket

In Help Scout, open a ticket in the configured mailbox and choose **Note**. The account writing the note must have its User ID in `HSTACK_HELPSCOUT_OPERATOR_IDS`. Start the note with `[hstack] [app-id]`, then describe the work. Example:

```text
[hstack] [cart-drawer] Investigate the add-to-cart error, fix it, and verify. Use Internal Notes only.
```

The watcher uses the app ID in the second bracketed pair to schedule the run. Runs for the same project or the same ticket execute in order. Runs for different projects may execute in parallel. If the note contains only `[hstack]`, or an app ID that is not in the routing table, the run executes on its own so Benny can classify it. Help Scout tags do not currently select a project for the watcher.

Benny saves the result by default, then tries to send a Help Scout `@mention` to the note author when the run reaches **Completed**. Add `[silent]` to disable the notification for that run.

To re-verify a merged PR or an already-fixed issue (without changing code or opening a new PR), use `[verify]` (for example `[verify] [cart-drawer] Re-check after PR #33 merged`, or `[verify] [silent] ...`). A `[verify]` run starts immediately, does not wait in the queue, and does not block other `[hstack]` runs.

See the [app ID, Help Scout tag, and Benny config table](08-calling-benny-from-tickets.md#app-ids) to choose the syntax for each app. That guide also has examples for the `[status]` and `[usage]` lookup commands.

### Reading the state

- **Request received** means the watcher created a tracking note.
- **Queued** shows the position and the ticket the request is waiting for. Position 1 is the next run in the waiting group. The watcher updates the position as the queue advances.
- **Running** means Benny has started. The final state is **Completed**, **Blocked**, or **Failed**.

## Preparing the environment file (`.env`)

Copy `.env.example` at the root of the `hstack` repository to `.env` (already covered by `.gitignore`), or create `%LOCALAPPDATA%\hstack-helpscout\watch.env`.

The order in which `watch-helpscout.ps1` selects environment files:

1. The `-EnvFile` parameter when explicitly passed.
2. The `.env` file at the root of the `hstack` repository (recommended).
3. `%LOCALAPPDATA%\hstack-helpscout\watch.env` (plus `%LOCALAPPDATA%\hstack-helpscout\cs-dashboard.env` when present).

For manual terminal runs, pass the environment files to Node.js with the `--env-file` option in the same order.

### Help Scout environment variables

| Variable | Value |
| --- | --- |
| `HELPSCOUT_APP_ID`, `HELPSCOUT_APP_SECRET` | OAuth (`client_credentials`) credentials for the Help Scout Inbox API. You may use `HELPSCOUT_ACCESS_TOKEN` instead when using a static token. |
| `HSTACK_HELPSCOUT_MAILBOX_ID` | The numeric ID of the Help Scout mailbox (for example `331595`). |
| `HSTACK_HELPSCOUT_OPERATOR_IDS` | Comma-separated User IDs of staff allowed to submit requests. |
| `HSTACK_HELPSCOUT_SINCE` | The scan start point in ISO 8601 with a time zone (the Windows script creates `since.txt` when unset). |
| `HSTACK_HELPSCOUT_STATE_DIR` | A separate directory for receipts, queues, and event logs outside Git (defaults to `%LOCALAPPDATA%\hstack-helpscout\state` when running `watch-helpscout.ps1`). |

### Runner and path environment variables

| Variable | Value |
| --- | --- |
| `HSTACK_BENNY_RUNNER` | Absolute path to the runner program (for example `C:/Users/<user>/.local/bin/claude.exe` or `C:/Users/<user>/AppData/Roaming/npm/cmdc.cmd`). |
| `HSTACK_BENNY_RUNNER_ARGS` | A JSON array of arguments placed before the prompt (for example `["--print"]` for Claude Code, `["-p", "--yolo", "--trust"]` for Command Code, or `["exec"]` for Codex). |
| `HSTACK_BENNY_WORKSPACE` | Absolute path to the workspace that holds the repositories and `benny-config/` (for example `D:/Code/Agapi`). |
| `HSTACK_BENNY_APP_ROUTES` | Absolute path to the JSON file that maps `app-id` to the absolute path of the corresponding Benny config file. |
| `HSTACK_BENNY_CONFIGURATION` | Absolute path to a Benny config when the watcher serves a single app and `HSTACK_BENNY_APP_ROUTES` is not set. |
| `HSTACK_BENNY_RUNS_DIR` | The directory for each run's `logs/`, `raw/`, `evidence/`, and `tmp/` (for example `D:/Code/hstack-helpscout/runs`). |
| `HSTACK_BENNY_EFFORT` | Reasoning level for `[hstack]` runs (`low`, `medium`, `high`). |
| `HSTACK_BENNY_VERIFY_EFFORT` | Reasoning level for `[verify]` runs (for example `low`). |
| `HSTACK_BENNY_WORKER_EFFORT` | Reasoning level for `benny-repair-worker.mjs` (`low`, `medium`, `high`). |
| `HSTACK_BENNY_SPAWN_STAGGER_MS` | Delay between parallel runner starts (default `5000` ms). |
| `MCP_TIMEOUT` | Maximum wait for an MCP command (recommended `60000`). |
| `HSTACK_CLAUDE_TRANSCRIPTS` | Optional when the Claude session directory differs from the default `~/.claude/projects/D--Agapi`. The watcher reads this directory to answer `[usage]`. |

### Shopify staging, Shop test, and 2FA environment variables

| Variable | Value |
| --- | --- |
| `HSTACK_STAGING_ORIGIN` | The HTTPS origin of the staging shop (for example `https://production-ykwcxpee.myshopify.com`). |
| `HSTACK_STAGING_PASSWORD` | The staging storefront password so `sign-in-cs-dashboard.mjs staging` can unlock a `/password` page automatically. |
| `HSTACK_SHOP_TEST_EMAIL` | A fallback test email when `shop-test-accounts.json` is absent. |
| `HSTACK_SHOPIFY_TOTP_SECRET` | A Base32 secret or `otpauth://totp/...` URI so `fill-shopify-totp.mjs` can fill the Shopify Admin 2FA code. The helper prefers the environment variable, then `shopify-totp.secret`, `cs-dashboard.env`, and `watch.env` under `%LOCALAPPDATA%\hstack-helpscout\`. |

### CS Dashboard environment variables

The runner resolves dashboard credentials by app name with this set:

- `CS_DASHBOARD_<APP>_URL`
- `CS_DASHBOARD_<APP>_USERNAME`
- `CS_DASHBOARD_<APP>_PASSWORD`

`<APP>` matches the apps configured in `.env.example`: `BOGO_PLUS`, `ADD_TO_CART`, `SNAP_CART_DRAWER`, `SNAP_B2B`, `SNAP_COD`, `SNAP_COUPON`, `SNAP_PRICE`, `WIZZ_NOTIFICATION_X`. Keep passwords in `.env` or a separate environment file and never expose them in logs or screenshots.

## Private configuration files in `%LOCALAPPDATA%\hstack-helpscout\`

Besides `.env`, prepare the following JSON files (outside Git):

1. **Routing table `app-routes.json`** (pointed to by `HSTACK_BENNY_APP_ROUTES`): maps each `app-id` (lowercase letters, digits, hyphens) to the absolute path of the corresponding Benny config file:

```json
{
  "bogo-plus": "D:/Code/Agapi/benny-config/bogo-plus.json",
  "snap-b2b": "D:/Code/Agapi/benny-config/snap-b2b.json"
}
```

2. **Shop test account list `shop-test-accounts.json`**: a JSON array of test account emails allowed for storefront experiments:

```json
[
  "qa-test-1@example.com",
  "qa-test-2@example.com"
]
```

Benny prefers a Chrome session already signed in to one of the listed accounts and verifies the identity before acting. When a code must arrive by Gmail, Benny uses only the inbox that matches the account being verified.

## Operating flow and helper commands

In the `hstack` source, the script lives at `automations/benny/scripts/helpscout-intake.mjs`. In an installed bundle, it lives at `benny/scripts/helpscout-intake.mjs` under the harness's documentation directory.

The main commands used during a run or while debugging:

- `intake` / `watch`: scan the mailbox, create intake notes, and dispatch runs to the runner.
- `bootstrap KEY [APP_ID...]`: load the accepted ticket, count attachments, route the app (`route`), read the config file, and run `preflight` in one call.
- `resume KEY`: reload the raw ticket and progress from the saved receipt.
- `attachments KEY [OUTDIR] [--ids ID1,ID2] [--include-own]`: download conversation attachments (defaults to `HSTACK_BENNY_RAW_DIR/attachments`).
- `stage KEY PHASE "DETAIL"`: write a milestone to `<KEY>.stages.jsonl` and `<KEY>.events.jsonl`, and update the progress note on Help Scout.
- `update KEY` (JSON on stdin): update the progress report or final result (`running`, `blocked`, `failed`, `done`).
- `verify-note KEY`: re-read the owned note on Help Scout to confirm its state, section, attachments, and `@mention`.
- `attach KEY <absolute-path>` and `mention KEY`: attach evidence and send the completion `@mention` for a manual run (when running through the watcher, the watcher uploads files in `HSTACK_BENNY_EVIDENCE_DIR` under 10 MB and sends the `@mention` after the runner exits).
- `route [APP_ID...]`: quickly check the routing table for one or more app IDs.

Each intake run handles one note and stores a receipt keyed by `<conversationId>-<noteId>`. When a note created by the agent must be deleted, ask the coordinating agent to perform the action in the Help Scout UI through Chrome DevTools MCP so it can match the exact note ID before deleting.

The watcher stores the runner's output and exit code in `runner-logs/<KEY>.log` (or `<runDir>/runner.log`). After the runner exits, if the note is still in the received or running state, the watcher writes a failure state into that same note.

If the intake receipt was saved but the response note ID was not recorded, check the Help Scout conversation before retrying, because the `POST` may have created the note successfully.

## Running the watcher in a terminal

After loading `.env`, run this from the `hstack` root:

```powershell
node --env-file=.env automations/benny/scripts/helpscout-intake.mjs watch
```

The watcher scans every 20 seconds when the API keeps up. The first pass uses the `HSTACK_HELPSCOUT_SINCE` point. Later passes fetch only tickets changed since the saved scan point, backing up 2 minutes so changes near the boundary are not missed. When Help Scout returns `429`, the watcher waits 60 seconds and retries. Press **Ctrl+C** to stop accepting new requests and let running work finish.

## Running in the background on Windows

```powershell
.\automations\benny\scripts\watch-helpscout.ps1 start
.\automations\benny\scripts\watch-helpscout.ps1 status
.\dist\claude-code\hstack\benny\scripts\watch-helpscout.ps1 update
.\automations\benny\scripts\watch-helpscout.ps1 stop
```

You can pass `-EnvFile` and `-CredentialsEnvFile` to select different environment files. Check `watch.err` for API or startup errors, `watch.log` for accepted request IDs, and `watch-update.log` to follow the watcher's self-update. Stop the watcher before changing credentials.

When building locally with the `hstack-local` marketplace installed, run `node scripts/build-harnesses.mjs` to rebuild `dist/`, update Claude Code, sync Cursor/Codex/Antigravity/Command Code, and schedule the Windows watcher update in the background (the watcher stops accepting new runs, finishes the current run, then loads the new build). Use `--build-only` when you only need `dist/`.

### Rule: check the CS Dashboard before changing source

Before changing source, Benny must check the CS Dashboard settings or overrides for the correct app and shop. When saving Custom JS on CS Dashboard, reject `MutationObserver`, `setTimeout`, and any code that force-enables or overrides native App Editor toggles at runtime. On non-`[verify]` `[hstack] [bogo-plus]` runs, Benny has standing authorization to save `wizz_custom.cart_refresh_script` when empty (or back up and overwrite it when fixing a cart refresh defect). Verify UI/CSS/JS overrides against the rendered widget on the merchant theme. If Benny chooses a source change, the result note must state which settings were checked and why the CS Dashboard option did not satisfy the request.
