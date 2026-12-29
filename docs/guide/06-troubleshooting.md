# Troubleshooting

> Vietnamese: [Read this page in Vietnamese](../vi/guide/06-xu-ly-su-co.md)

| Symptom | What to check |
| --- | --- |
| A skill does not appear | Run `node scripts/setup.mjs` to reinstall into the active harness, then check the invocation syntax against the [syntax table](01-installation.md#3-invocation-syntax-per-harness), the installed directory name, and the workspace location. Open a new session and search for `hstack-help` in the skill list. |
| The skill appears but its adapter link is broken | Compare the installed bundle with `dist/<harness>`. Copy the whole documentation tree alongside the skills and keep the directory structure. |
| The build reports `dist is out of date` | Run `node scripts/build-harnesses.mjs` and check again. If `dist/` is a directory you created yourself, move it first so the generator owns the `dist/` name. |
| hstack code changed but the watcher/agent still uses the old build | Run `node scripts/build-harnesses.mjs` (without `--build-only`) to sync every harness and schedule `watch-helpscout.ps1 update`. Check `watch-update.log`. |
| A model override has no effect | Check the model-rule path in the adapter and the model/effort values the current session accepts. |
| Chrome DevTools MCP lists no pages or is stuck on `Allow remote debugging?` | Make sure the MCP server runs through the `chrome-mcp-with-consent.mjs` wrapper, Chrome uses the **English** UI, and `MCP_TIMEOUT=60000` is set. Check the logs under `state/chrome-consent`. |
| The `mock_network` tool is missing or file reads are blocked during JS/CSS overrides | Add `--category-network-mocks` and `--filesystem-root <workspace>` (for example `D:/Code/Agapi`) to the `chrome-devtools` MCP `args` configuration. |
| Staging preflight rejects the URL or marker | Match the exact HTTPS origin, check redirects, and read the marker on the correct tab. If staging redirects to `/password`, check `HSTACK_STAGING_ORIGIN` and `HSTACK_STAGING_PASSWORD`. |
| `preflight.mjs validate` reports `ENOENT` or `must stay inside the workspace` | Run the command from the **workspace root** (for example `D:\Code\Agapi`, not `D:\Code\Agapi\hstack`) and confirm the `staging.featureMap` file exists in the app repository. |
| `annotate-evidence.py` reports a missing library or cannot trim video | Install Pillow (`pip install pillow`) and make sure `ffmpeg` is on `PATH`. Confirm the result is under 10 MB. |
| `fill-shopify-totp.mjs` does not fill the 2FA code | Check `HSTACK_SHOPIFY_TOTP_SECRET` in `.env` (or `shopify-totp.secret` / `watch.env` under `%LOCALAPPDATA%\hstack-helpscout\`). |
| `benny-worktree.mjs` reports `symlinked node_modules` or a missing target | Remove the `node_modules` that points at a junction/symlink and create a clean worktree. For multi-project repositories (`snap-b2b`, `wi2b`), pass `--target <target-name>` matching `worktree.targets` in `benny-config`. |
| A draft already exists | Check the repository, base, head, and draft state. Benny verifies the existing fix through its own flow to avoid opening a duplicate PR. |

**`benny-local-dev.mjs` / Cloudflare Quick Tunnel rate-limited:** When `shopify app dev` fails to create a Cloudflare Quick Tunnel (429 / rate limit), pass `--use-localhost` (using `localDev.localhostPort` from `benny-config/<app>.json`) or let `benny-local-dev.mjs start` fall back automatically to localhost mode for Embedded Admin verification. Run `benny-local-dev.mjs stop <config>` afterward to stop the server and restore temporary port overrides.

When reporting a bug, include the harness and version, the entry point you used, the command or action that reproduces it, the observed result, and the first error. Remove customer data, tokens, and internal information before sharing.
