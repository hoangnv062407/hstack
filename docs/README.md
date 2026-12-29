# hstack documentation

> Vietnamese: [Read this page in Vietnamese](vi/README.md)

hstack shares engineering skills and playbooks across Cursor, Claude Code, Codex CLI, Antigravity, and Command Code. Benny adds a Help Scout ticket workflow for Shopify apps (merchant storefronts, CS Dashboard, `hoang2nd` local dev, and staging when appropriate).

| What you want | Guide |
| --- | --- |
| Prepare the environment, build, and install for your harness | [01 · Installation](guide/01-installation.md) |
| Pick a playbook, write verifiable requests, and develop a new feature | [02 · Using hstack-mode](guide/02-hstack-mode.md) |
| Understand how adapters choose commands, agents, and worktrees | [Harness adapters](harness/README.md) |
| Verify a fix and prepare a draft PR | [03 · Verification and draft PR](guide/03-verification.md) |
| Configure the workspace, `benny-config`, and Benny helper scripts | [04 · Benny workflow](guide/04-benny-workflow.md) |
| Add a skill or change an adapter | [05 · Customizing hstack](guide/05-customization.md) |
| Troubleshoot installation, MCP, preflight, worktrees, or staging | [06 · Troubleshooting](guide/06-troubleshooting.md) |
| Configure `.env`, credentials, and the Help Scout watcher | [07 · Help Scout intake](guide/07-helpscout-intake.md) |
| Call Benny from a ticket, look up app IDs, and copy request examples | [08 · Calling Benny from a Help Scout ticket](guide/08-calling-benny-from-tickets.md) |

## Setup path from scratch

1. Install the prerequisites, run `npm run setup` (or `node scripts/setup.mjs`) to build and install into your harness, then attach Chrome DevTools MCP per [01 · Installation](guide/01-installation.md).
2. Create a `benny-config/<app>.json` file for each app and validate it with `preflight.mjs validate` per [04 · Benny workflow](guide/04-benny-workflow.md).
3. Create `.env`, `app-routes.json`, and `shop-test-accounts.json`, then start the watcher per [07 · Help Scout intake](guide/07-helpscout-intake.md).
4. Look up trigger syntax and app IDs in [08 · Calling Benny from a Help Scout ticket](guide/08-calling-benny-from-tickets.md).

The documentation layout follows [pstack docs](https://github.com/cursor/plugins/tree/main/pstack/docs). The commands, paths, and operating rules in this bundle apply to hstack.
