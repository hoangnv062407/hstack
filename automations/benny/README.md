# Benny

Benny handles support requests from Help Scout. The configured watcher claims an authorized request and launches a workspace runner for intake, reproduction, and verification. Benny uses the shared Bug fix playbook directly, with Chrome DevTools MCP on the approved ticket-linked storefront for storefront-only symptoms, or with local or isolated staging checks when the selected route needs them. Browser-local overrides can verify a frontend candidate on the original theme. The manual entry points below also support a selected ticket.

1. Run `hstack-setup-benny` once for the workspace. Prepare a workspace-owned configuration from the [example](templates/configuration.example.json).
2. Run `hstack-triage-issue-reports` with an open Help Scout conversation and the configuration path.
3. Run `hstack-reproduce-and-fix-issues` with the accepted triage output and configuration path. Pass the intent to publish a draft explicitly if desired.

Use the [Benny policy](policy.md) throughout. Help Scout is read-only by default. The coordinator may add one internal note only on explicit request. Configure the watcher and runner using the [Help Scout intake guide](../../docs/guide/07-helpscout-intake.md).

## Chrome DevTools MCP consent on Windows

Agents can run the [Chrome consent helper](scripts/allow-chrome-debugging.ps1) while starting an authorized direct Chrome DevTools MCP connection. Run it concurrently with the connection, in the same signed-in Windows desktop as the intended Chrome window.

```powershell
powershell.exe -NoProfile -File <helper-path> -WaitSeconds 30
```

Use the absolute path to the installed helper under `benny/scripts/`, or the source path under `automations/benny/scripts/`. When multiple Chrome windows are open, pass `-ChromeWindowHandle` for the intended window. Use `-DryRun` to inspect matching without clicking. The helper only handles the native English Chrome dialog titled `Allow remote debugging?`. It cannot identify the requester from the dialog, so start it only for a connection attempt you control and avoid concurrent debugging requests. After a click, confirm attachment with Chrome DevTools MCP `list_pages`. If the MCP connection fails or times out, follow the existing connection failure procedure.
