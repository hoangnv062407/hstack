# hstack

> Tiếng Việt: [README tiếng Việt](README.vi.md)

hstack bundles engineering playbooks adapted from [pstack](https://github.com/cursor/plugins/tree/main/pstack), plus a local Help Scout support workflow for Shopify development and staging stores.

Read the [hstack documentation](docs/README.md) ([tiếng Việt](docs/vi/README.md)) for installation, per-harness adapters, fix verification, and the Benny workflow.

## Quick start

Requires Node.js 22 or later and at least one supported harness.

```sh
npm run setup
# or: node scripts/setup.mjs
```

The setup script checks Node.js, creates `.env` from `.env.example` when missing, builds `dist/`, and installs or syncs into every harness it detects:

- **Claude Code** — registers the `hstack-local` marketplace pointing at `dist/claude-code` and installs `hstack@hstack-local` at user scope.
- **Cursor** — syncs into `~/.cursor/plugins/local/hstack/`.
- **Codex CLI** — syncs `hstack-*` skills and agents into `~/.agents/` and `~/.codex/agents/`.
- **Antigravity** — syncs into `~/.gemini/config/`.
- **Command Code** — syncs `hstack-*` skills and agents into `~/.commandcode/skills/` and `~/.commandcode/agents/`, with docs in `~/.commandcode/hstack/`.

Options: `--check` verifies `dist/` without building or installing, `--skip-build` prints the summary only, `--no-env` skips `.env` creation, `--help`.

Open a new session and invoke a skill with the syntax for your harness. The generator writes the same form into every bundled skill and agent.

| Harness | Invocation |
| --- | --- |
| Claude Code | `/hstack:<skill>` — e.g. `/hstack:hstack-help`, `/hstack:hstack-setup` |
| Cursor | `/hstack-<skill>` — e.g. `/hstack-help`, `/hstack-setup` |
| Codex CLI | `$hstack-<skill>` — e.g. `$hstack-help`, `$hstack-setup` |
| Antigravity | `/hstack-<skill>` — e.g. `/hstack-help`, `/hstack-setup` |
| Command Code | `/hstack-<skill>` — e.g. `/hstack-help`, `/hstack-setup` |

## Build

The generator uses the Node standard library only.

```sh
node scripts/build-harnesses.mjs            # build, then install/update detected harnesses
node scripts/build-harnesses.mjs --build-only
node scripts/build-harnesses.mjs --check
npm run build
npm run check
```

Edit `core/`, `adapters/`, `automations/benny/`, `manifests/`, or `docs/` and rebuild. The build owns `dist/`. Deploy the whole selected layout, including its adapter and guides.

A plain build (`node scripts/build-harnesses.mjs` or `npm run build`) also installs or syncs every harness it detects. `--build-only` writes `dist/` without touching installed harnesses. The copy steps in the table are the manual fallback when detection fails or you need a workspace-local install.

| Harness | Install layout | Support triage |
| --- | --- | --- |
| Cursor | `node scripts/setup.mjs` syncs `dist/cursor/` into `~/.cursor/plugins/local/hstack/`; enable hstack in Customize. | `/hstack-triage-issue-reports` |
| Claude Code | `node scripts/setup.mjs` registers the local marketplace and installs `hstack@hstack-local`; for a one-off test use `claude --plugin-dir ./dist/claude-code`. | `/hstack:hstack-triage-issue-reports` |
| Codex CLI | `node scripts/setup.mjs` syncs `hstack-*` skills and agents into `~/.agents/` and `~/.codex/agents/`. For a workspace-local install, copy from `dist/codex/` and merge `AGENTS.md`. | `$hstack-triage-issue-reports` |
| Antigravity | `node scripts/setup.mjs` syncs into `~/.gemini/config/`. For a workspace-local install, copy from `dist/antigravity/` and merge `.agents/AGENTS.md`. | `/hstack-triage-issue-reports` |
| Command Code | `node scripts/setup.mjs` syncs `hstack-*` skills and agents into `~/.commandcode/skills/` and `~/.commandcode/agents/`, with docs in `~/.commandcode/hstack/`. For a workspace-local install, copy from `dist/command-code/.commandcode/` and merge `.commandcode/AGENTS.md`. | `/hstack-triage-issue-reports` |

For a shared Codex and Antigravity checkout, install the shared skills and documentation once, keep both agent directories, and follow the adapter for the active harness.

Run `hstack-mode` for general engineering. For support, start with `hstack-setup-benny` and the [Benny workflow](automations/benny/README.md). Benny requires direct Chrome DevTools MCP access to the existing local Chrome session, an approved work surface. Staging routes require an exact staging origin, an observable marker, and a preview that can run the code under test. Help Scout defaults to read-only. The publication path is a verified draft PR with an empty body.

The source carries the [hstack license](LICENSE). Bundled `deslop` carries its own upstream license in its skill directory.

For staff-triggered intake, see [how to call Benny from a Help Scout ticket](docs/guide/08-calling-benny-from-tickets.md) and the [watcher setup guide](docs/guide/07-helpscout-intake.md).
