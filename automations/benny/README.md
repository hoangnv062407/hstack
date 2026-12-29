# Benny

Benny handles support requests from Help Scout. The watcher launches a coordinator that owns reproduction, browser verification and publication. For shared-source repairs the coordinator uses separate investigation and implementation workers in an isolated worktree. Browser checks use Chrome DevTools MCP on the approved storefront, with local or staging verification when required. The manual entry points below also support a selected ticket.

1. Run `hstack-setup-benny` once for the workspace. Prepare a workspace-owned configuration from the [example](templates/configuration.example.json).
2. Run `hstack-triage-issue-reports` with an open Help Scout conversation and the configuration path.
3. Run `hstack-reproduce-and-fix-issues` with the accepted triage output and configuration path. Verified repository code fixes open a draft PR by default unless the request explicitly asks to keep changes local or skip PR creation.

Use the [Benny policy](policy.md) throughout. Authorized Help Scout intake runs post progress notes, evidence attachments, and the `@mention` completion note automatically via the Inbox API. Configure the watcher and runner using the [Help Scout intake guide](../../docs/guide/07-helpscout-intake.md).

## Chrome DevTools MCP consent on Windows

The [Chrome MCP wrapper](scripts/chrome-mcp-with-consent.mjs) starts the [consent helper](scripts/allow-chrome-debugging.ps1) in the same signed-in Windows desktop as Chrome. It waits for the helper to report `CONSENT_READY` before sending the first `list_pages` request. That request can trigger the native consent popup. Browser work proceeds after `list_pages` succeeds. On failure, the wrapper returns the error and holds back any pending tool calls.

For ticket runs the wrapper refuses requests to create a named `isolatedContext`. Benny starts in the existing Chrome window and checks for an authorized signed-in account before starting sign-in or registration. A journey that requires a different identity can use a matching session already open.

Connection diagnostics are stored in `<runsRoot>/<key>/chrome-consent` under the configured runs directory. The JSONL filename starts with the request key when available. Entries report the MCP process start, the request and response timestamps for `initialize` and `tools/list`, and any outstanding startup requests when the client disconnects or the process exits. Browser connection entries report helper startup and readiness, the `list_pages` request and result, and whether the dialog was found and Allow invoked. Manual sessions use the `session` prefix.

```powershell
powershell.exe -NoProfile -File <helper-path> -WaitSeconds 30
```

Use the absolute path to the installed helper under `benny/scripts/`, or the source path under `automations/benny/scripts/`. When multiple Chrome windows are open, pass `-ChromeWindowHandle` for the intended window. Use `-DryRun` to inspect matching without clicking. The helper only handles the native English Chrome dialog titled `Allow remote debugging?`. It cannot identify the requester from the dialog, so start it only for a connection attempt you control and avoid concurrent debugging requests. After a click, confirm attachment with Chrome DevTools MCP `list_pages`. If the MCP connection fails or times out, follow the existing connection failure procedure.
